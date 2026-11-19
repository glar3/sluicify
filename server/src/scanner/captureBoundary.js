// The boundary around response-text capture (V1a, synthetic fixtures only). Shared by the scanner and the app,
// so it lives in scanner/ (the scanner image copies only scanner/, middleware/ and origin.js).
//
// Capture is a test facility. It can only ever see names that can never resolve on the public internet:
//
//   - FIXTURE HOSTS are hostnames under the reserved `.test` top-level domain (RFC 6761). Not IP literals, not
//     `localhost`, not wildcards, not any public name. A configuration that lists anything else is refused.
//   - The scanner reads its OWN list from its own environment. The app's signed ticket can ask for capture but
//     cannot widen the list, so a mistake or compromise in the app cannot point capture at a real site.
//   - A body is kept only if the page's final host AND that body's own request host are fixture hosts, so a
//     fixture page that pulls a script from a real CDN never keeps the CDN's bytes.
//   - Capture refuses to run on a Chromium build that has not passed the V0 fixture matrix (an exact version).
//
// None of this makes capture safe for real sites. It makes it impossible to run on them.

export const CAPTURE_LIMITS = {
  bodyBytes: 256 * 1024, // counted (wire-side) bytes per body; decoding can grow a body to at most 3x (see the design doc)
  scanBytes: 2 * 1024 * 1024, // counted bytes per scan
  bodies: 50, // bodies per scan
  tracked: 2000, // request records kept while capturing (state stays bounded)
  urlChars: 2048, // stored per record (a data: URL can be megabytes)
};

// Exact Chromium versions that passed the V0 fixture matrix. There is no override.
export const VALIDATED_CHROMIUM = new Set(["153.0.8010.12"]);

const MAX_HOSTS = 8;
// one or more labels, then ".test"
const FIXTURE_HOST = /^(?=.{6,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+test$/;

// "a.test, b.test" -> { hosts: Set, rejected: [entries that are not fixture hostnames] }
export function parseFixtureHosts(text) {
  const hosts = new Set();
  const rejected = [];
  for (const raw of String(text ?? "").split(/[,\s]+/).filter(Boolean)) {
    const host = raw.toLowerCase();
    if (FIXTURE_HOST.test(host) && hosts.size < MAX_HOSTS) hosts.add(host);
    else rejected.push(raw.slice(0, 80));
  }
  return { hosts, rejected };
}

export const isFixtureHost = (hosts, hostname) => typeof hostname === "string" && hosts.has(hostname.toLowerCase().replace(/\.$/, ""));
export const hostOfUrl = (raw) => {
  try {
    return new URL(raw).hostname;
  } catch {
    return null;
  }
};

// Whether the scanner may capture for this job. { ok:true } or { ok:false, reason }.
// `requested` comes from the signed ticket; everything else is the scanner's own knowledge.
export function captureGate({ requested, hosts, browserVersion, targetHost }) {
  if (!requested) return { ok: false, reason: "not-requested" };
  if (!hosts || hosts.size === 0) return { ok: false, reason: "capture-not-configured" };
  if (!isFixtureHost(hosts, targetHost)) return { ok: false, reason: "host-not-allowed" };
  if (!VALIDATED_CHROMIUM.has(browserVersion)) return { ok: false, reason: "chromium-version-not-validated" };
  return { ok: true };
}
