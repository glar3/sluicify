// The copy of a scan that a public share link shows. Built by copying named
// fields one by one from the saved scan, never by deleting fields from it, so
// anything new added to scans stays private until it's added here on purpose.
// When a value can't be shown safely, it's left out.

const GROUPS = new Set(["media", "segment", "image", "api", "tracker", "script", "page", "other"]);

// Path segments (and host labels) that look like secrets: long hex, UUIDs,
// JWTs, emails/handles, and long runs mixing letters and digits.
const SECRETISH = [
  /^[0-9a-f]{16,}$/i,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^eyJ[\w-]*\.[\w-]*/,
  /@/,
  /^(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{20,}$/i,
];
const secretish = (s) => SECRETISH.some((r) => r.test(s));

// Scheme, host and path only. The query and fragment are dropped (`query`
// says whether there was one). data:/blob: keep only their scheme.
export function publicUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") return { url: url.protocol, query: false };
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname
    .split(".")
    .map((label) => (secretish(label) ? "redacted" : label))
    .join(".");
  const path = url.pathname
    .split("/")
    .map((seg) => {
      try {
        return secretish(decodeURIComponent(seg)) ? ":redacted" : seg;
      } catch {
        return ":redacted";
      }
    })
    .join("/");
  const port = url.port ? `:${url.port}` : "";
  return { url: `${url.protocol}//${host}${port}${path}`.slice(0, 500), query: Boolean(url.search) };
}

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : null);

// Query parameter NAMES (what a tracker sends), never their values.
function paramNames(raw) {
  try {
    return [...new Set(new URL(raw).searchParams.keys())].filter((k) => /^[\w.[\]-]{1,40}$/.test(k)).slice(0, 30);
  } catch {
    return [];
  }
}

// Request headers that never carry anything about a person (the scanner's
// own browser sends them); everything else stays private.
const PUBLIC_HEADERS = ["accept", "content-type", "user-agent"];
const publicHeaders = (headers = {}) =>
  Object.fromEntries(PUBLIC_HEADERS.filter((h) => typeof headers[h] === "string").map((h) => [h, headers[h].slice(0, 200)]));
const int = (v) => (Number.isFinite(v) ? Math.round(v) : null);
const bool = (v) => v === true;

function publicRequest(e, group) {
  const where = publicUrl(e.url);
  if (!where) return null;
  const mime = /^[\w.+-]+\/[\w.+-]+/.exec(e.contentType ?? "")?.[0]?.toLowerCase() ?? null;
  return {
    group,
    method: /^[A-Z]{3,7}$/.test(e.method) ? e.method : "GET",
    url: where.url,
    query: where.query,
    params: paramNames(e.url),
    headers: publicHeaders(e.headers),
    type: /^[a-z]{2,20}$/.test(e.type) ? e.type : "other",
    status: int(e.status),
    mime,
    size: int(e.size),
    thirdParty: bool(e.thirdParty),
    tracker: str(e.tracker, 100),
    trackerCategory: str(e.trackerCategory, 60),
    cloaked: bool(e.trackerCloaked),
    blocked: bool(e.blocked),
    // The browser's error code only (net::ERR_…), never free text.
    failed: e.error ? (/net::ERR_[A-Z_]+/.exec(e.error)?.[0] ?? "failed") : null,
  };
}

function publicReport(r) {
  if (!r) return null;
  const reason = (x) => ({ key: str(x.key, 30), tone: str(x.tone, 10), text: str(x.text, 300) });
  return {
    grade: /^[A-F]$/.test(r.grade) ? r.grade : null,
    label: str(r.label, 40),
    score: int(r.score),
    reasons: (r.reasons ?? []).slice(0, 10).map(reason),
    breakdown: (r.breakdown ?? []).slice(0, 10).map((b) => ({ key: str(b.key, 30), label: str(b.label, 40), points: int(b.points), rule: str(b.rule, 120) })),
    counts: Object.fromEntries(Object.entries(r.counts ?? {}).map(([k, v]) => [k, int(v)])),
    trackers: (r.trackers ?? []).slice(0, 200).map((t) => str(t, 100)),
    consent: { tool: str(r.consent?.tool, 60), trackersBeforeConsent: int(r.consent?.trackersBeforeConsent) },
  };
}

// saved: the parsed saved snapshot. Cookies become counts and the domains of
// other sites' cookies: no names, no values.
export function publicSnapshot(saved, { capturedAt, sharedBy = null }) {
  const requests = [];
  for (const [group, list] of Object.entries(saved.groups ?? {})) {
    if (!GROUPS.has(group)) continue;
    for (const e of list) {
      const r = publicRequest(e, group);
      if (r) requests.push(r);
    }
  }
  const cookies = saved.cookies ?? [];
  const others = cookies.filter((c) => c.thirdParty);
  return {
    v: 2,
    sharedBy: str(sharedBy, 40), // the owner's display name, only if they chose to show it
    url: publicUrl(saved.url),
    finalHost: str(publicUrl(saved.finalUrl)?.url.replace(/^https?:\/\/([^/]+).*$/, "$1"), 255),
    capturedAt,
    total: requests.length,
    report: publicReport(saved.report),
    cookies: {
      total: cookies.length,
      thirdParty: others.length,
      domains: [...new Set(others.map((c) => str(c.domain, 255)).filter(Boolean))].sort().slice(0, 200),
    },
    requests,
  };
}
