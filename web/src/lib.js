import {
  Braces,
  Code2,
  FileText,
  Film,
  Image,
  Layers,
  LayoutList,
  Radar,
  Shapes,
} from "lucide-react";

export const GROUPS = [
  { key: "all", label: "All", icon: LayoutList },
  { key: "media", label: "Media", icon: Film },
  { key: "segment", label: "Segments", icon: Layers },
  { key: "image", label: "Images", icon: Image },
  { key: "api", label: "API", icon: Braces },
  { key: "tracker", label: "Trackers", icon: Radar },
  { key: "script", label: "Scripts", icon: Code2 },
  { key: "page", label: "Page", icon: FileText },
  { key: "other", label: "Other", icon: Shapes },
];
export const GROUP_BY_KEY = Object.fromEntries(GROUPS.map((g) => [g.key, g]));

// "example.com" -> "https://example.com"
export function normalizeUrl(input) {
  const trimmed = input.trim();
  if (!trimmed) return "";
  return /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

// Brushing and linking: light up the request rows that share a host or tracker
// with whatever the pointer is on in the details panel. Rows carry data-host and
// data-tracker; this only flips data-brushed, so no row re-renders.
export function brushRows(match) {
  for (const row of document.querySelectorAll("tr[data-host]")) {
    const on = match && (match.host ? row.dataset.host === match.host : row.dataset.tracker === match.tracker);
    if (on) row.setAttribute("data-brushed", "");
    else row.removeAttribute("data-brushed");
  }
}

// What changed between two scans of the same page, in one line.
export const summarizeScan = (d) => ({ grade: d.report?.grade ?? null, trackers: d.report?.counts?.trackers ?? 0, total: d.total ?? 0 });

const change = (n, one, many) => `${Math.abs(n)} ${n < 0 ? "fewer" : "more"} ${Math.abs(n) === 1 ? one : many}`;

export function scanDelta(before, after) {
  const parts = [];
  if (before.grade && after.grade && before.grade !== after.grade) parts.push(`${before.grade} to ${after.grade}`);
  if (after.trackers !== before.trackers) parts.push(change(after.trackers - before.trackers, "tracker", "trackers"));
  if (after.total !== before.total) parts.push(change(after.total - before.total, "request", "requests"));
  return `Since the last scan: ${parts.length ? parts.join(", ") : "no change"}.`;
}

// The sample report's made-up hosts never resolve, so its images come from small illustrations
// bundled with the app (web/public/sample). Entries carry `sample` from the scan data, not from
// the host name. Returns null for anything without an illustration (video, audio, trackers).
const POSTERS = [
  [/masthead/i, "masthead"],
  [/poster/i, "brief"],
  [/harbour/i, "harbour"],
  [/market/i, "market"],
  [/council/i, "council"],
];
export function samplePoster(entry) {
  if (!entry.sample || previewKind(entry) !== "image") return null;
  const hit = POSTERS.find(([re]) => re.test(entry.url));
  return hit ? `/sample/${hit[1]}.svg` : null;
}

export function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// Only real web links may be opened; anything else (data:, blob:) is shown, not linked.
export const safeHref = (url) => (/^https?:\/\//i.test(url) ? url : undefined);

// The file a request is for: last path segment, decoded, no query. Root paths
// show the host, data:/blob: their scheme, a shared redacted segment "name hidden".
export function nameOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "data:" || u.protocol === "blob:") return u.protocol;
    const seg = u.pathname.split("/").filter(Boolean).pop();
    if (!seg) return u.hostname;
    if (seg === ":redacted") return "name hidden";
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  } catch {
    return url.slice(0, 40);
  }
}

// Directory part of a path: "/a/b/c.ts" -> "/a/b/".
export function dirOf(url) {
  try {
    const { pathname } = new URL(url);
    return pathname.slice(0, pathname.lastIndexOf("/") + 1);
  } catch {
    return "";
  }
}

const seqOf = (e) => e.seq ?? e.id;

export const SORTS = {
  order: { label: "Load order", fn: (a, b) => seqOf(a) - seqOf(b) },
  size: { label: "Largest first", fn: (a, b) => (b.size ?? -1) - (a.size ?? -1) },
  problems: { label: "Problems first", fn: (a, b) => Number(isProblem(b)) - Number(isProblem(a)) || seqOf(a) - seqOf(b) },
  host: { label: "By domain", fn: (a, b) => hostOf(a.url).localeCompare(hostOf(b.url)) || seqOf(a) - seqOf(b) },
};

// Turns the filtered, sorted entries into list rows. Segments that share a
// host and folder (3 or more) collapse into one group row at the place of
// their first member; `expanded` is a Set of group keys. Not grouped when the
// Segments filter is selected or grouping is off.
export function rowsFor(entries, { groupSegments = false, expanded = new Set(), group } = {}) {
  const flat = entries.map((entry) => ({ kind: "entry", entry, indent: false }));
  if (!groupSegments || group === "segment") return flat;
  const buckets = new Map();
  for (const e of entries) {
    if (e.group !== "segment") continue;
    const key = `${hostOf(e.url)}${dirOf(e.url)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), e]);
  }
  const rows = [];
  const done = new Set();
  for (const e of entries) {
    const key = `${hostOf(e.url)}${dirOf(e.url)}`;
    const members = e.group === "segment" ? buckets.get(key) : null;
    if (!members || members.length < 3) {
      rows.push({ kind: "entry", entry: e, indent: false });
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    const open = expanded.has(key);
    rows.push({
      kind: "group",
      key,
      open,
      members,
      host: hostOf(e.url),
      name: key.slice(key.indexOf("/")) || "/",
      failed: members.filter(isProblem).length,
      size: members.some((m) => m.size != null) ? members.reduce((n, m) => n + (m.size ?? 0), 0) : null,
    });
    if (open) for (const m of members) rows.push({ kind: "entry", entry: m, indent: true });
  }
  return rows;
}

export const DEFAULT_FILTERS = {
  groupSegments: true,
  group: "all",
  query: "",
  thirdOnly: false,
  view: "list",
  sort: "order",
  domain: null,
  problemsOnly: false,
};

// Which filtering restrictions are on. Sort, layout and grouping arrange the list rather than
// narrow it, and the search text is visible in its own field, so none of those count here.
export function activeFilterKeys({ group, domain, thirdOnly, problemsOnly }) {
  return [group && group !== "all" && "group", domain && "domain", thirdOnly && "third", problemsOnly && "problems"].filter(Boolean);
}

export function filterEntries(entries, filters) {
  const { group, query, thirdOnly, domain, problemsOnly, sort } = filters;
  const q = query.trim().toLowerCase();
  return entries
    .filter(
      (e) =>
        (group === "all" || e.group === group) &&
        (!thirdOnly || e.thirdParty) &&
        (!domain || hostOf(e.url) === domain) &&
        matchesProblem(e, problemsOnly) &&
        (!q ||
          e.url.toLowerCase().includes(q) ||
          e.type.includes(q) ||
          (e.contentType ?? "").includes(q) ||
          (e.tracker ?? "").toLowerCase().includes(q)),
    )
    .toSorted(SORTS[sort]?.fn ?? SORTS.order.fn);
}

// What went wrong with a request: "http" (the server answered 4xx/5xx), "network" (no answer at
// all: blocked, refused, DNS, timeout), or null. Cancelled requests (ERR_ABORTED) are normal page behaviour.
export function problemKind(e) {
  if (e.blocked) return "network";
  if (e.status == null) return e.error && !e.error.includes("ERR_ABORTED") ? "network" : null;
  return e.status >= 400 ? "http" : null;
}

export const isProblem = (e) => problemKind(e) !== null;

// problemsOnly is false, true (any problem), "http" or "network".
const matchesProblem = (e, want) => !want || (want === true ? isProblem(e) : problemKind(e) === want);

// Request counts per group plus how many failed each way, for the toolbar.
export function countEntries(entries) {
  const c = { all: entries.length, http: 0, network: 0 };
  for (const e of entries) {
    c[e.group] = (c[e.group] ?? 0) + 1;
    const k = problemKind(e);
    if (k) c[k]++;
  }
  return c;
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function formatDate(ms) {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

// "in 6 days", "in 3 h", "in 12 min"
export function timeLeft(ms) {
  const s = Math.round((ms - Date.now()) / 1000);
  if (s <= 0) return "now";
  if (s < 3600) return `in ${Math.max(1, Math.floor(s / 60))} min`;
  if (s < 86400) return `in ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return `in ${d} ${d === 1 ? "day" : "days"}`;
}

export function timeAgo(iso) {
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

// What a company is for, in plain words, from the categories the tracker list gives it. Only categories we recognise
// are reworded; any other category is shown as the list gave it, and no category at all says so.
const PURPOSES = [
  [/session|replay|recording/i, "Session-recording tools"],
  [/audience/i, "Audience measurement"],
  [/analytics/i, "Visitor statistics"],
  [/advertis|ad motivated|ad fraud|action pixel|retarget/i, "Advertising"],
  [/social/i, "Social tracking"],
];
export function companyPurpose(categories = []) {
  const found = [];
  for (const category of categories) {
    const known = PURPOSES.find(([re]) => re.test(category))?.[1];
    const text = known ?? (/^tracking$/i.test(category) ? "Tracking, purpose not listed" : category[0]?.toUpperCase() + category.slice(1));
    if (text && !found.includes(text)) found.push(text);
  }
  return found.length ? found.slice(0, 2).join(", ") : "Purpose not listed";
}

// An address without its scheme and trailing slash, for showing (never for linking).
export const trimUrl = (url) => String(url).replace(/^https?:\/\//i, "").replace(/\/$/, "");

// "13 h ago", "3 days ago": the plain relative time for a saved scan (older than a month: the date).
export function relativeAgo(ms, now = Date.now()) {
  const s = Math.round((now - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d < 31 ? `${d} ${d === 1 ? "day" : "days"} ago` : new Date(ms).toLocaleDateString();
}

export function formatBytes(n) {
  if (n == null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

export function previewKind(entry) {
  // Never preview trackers: loading the pixel would report the viewer's visit to them.
  if (entry.tracker) return null;
  // Playlist chunks (.ts etc.) rarely play alone; the glossary says to play the playlist.
  if (entry.group === "segment") return null;
  const ct = (entry.contentType ?? "").toLowerCase();
  const path = (() => {
    try {
      return new URL(entry.url).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();
  if (ct.includes("mpegurl") || path.endsWith(".m3u8")) return "hls";
  if (ct.includes("dash+xml") || path.endsWith(".mpd")) return "dash";
  if (ct.startsWith("image/") || entry.type === "image") return "image";
  if (ct.startsWith("video/") || /\.(mp4|webm|mov)$/.test(path)) return "video";
  if (ct.startsWith("audio/") || /\.(mp3|m4a|ogg|wav|aac)$/.test(path)) return "audio";
  return null;
}

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function toCurl(entry) {
  const parts = [`curl ${shellQuote(entry.url)}`];
  if (entry.method !== "GET") parts.push(`-X ${entry.method}`);
  for (const [k, v] of Object.entries(entry.headers ?? {})) {
    if (k.startsWith(":") || v === "[redacted]") continue;
    parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  }
  return parts.join(" \\\n  ");
}

export function statusTone(status) {
  if (status == null) return "text-muted";
  if (status < 300) return "text-success";
  if (status < 400) return "text-muted";
  return "text-danger";
}

export function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// This tab's view state (sessionStorage), so a refresh lands on the same tab,
// filters and selection. The scan itself comes from the scan store below.
const UI_KEY = "sluicify:ui";

export function loadUi() {
  try {
    return JSON.parse(sessionStorage.getItem(UI_KEY));
  } catch {
    return null;
  }
}
export function saveUi(ui) {
  try {
    if (ui == null) sessionStorage.removeItem(UI_KEY);
    else sessionStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch {
    // storage blocked: a refresh just starts on the verdict
  }
}

// Full results, in IndexedDB (too big for localStorage), so a refresh or a
// click on a recent scan shows it again without rescanning. Every call
// resolves, to null when storage is blocked. For signed-in accounts the server
// is the real store; these copies only cover being offline.
function withScans(mode, fn) {
  return new Promise((resolve) => {
    let open;
    try {
      open = indexedDB.open("sluicify", 1);
    } catch {
      return resolve(null);
    }
    open.addEventListener("upgradeneeded", () => open.result.createObjectStore("scans"));
    open.addEventListener("error", () => resolve(null));
    open.addEventListener("success", () => {
      const db = open.result;
      const tx = db.transaction("scans", mode);
      const req = fn(tx.objectStore("scans"));
      tx.addEventListener("complete", () => {
        db.close();
        resolve(req?.result ?? null);
      });
      // A failed request aborts the transaction, so this covers errors too.
      tx.addEventListener("abort", () => {
        db.close();
        resolve(null);
      });
    });
  });
}

// Offline copies are kept per partition: "anon" for signed-out scans, or
// "u:<user id>" for an account. Keys look like "<partition>|<url or scan id>",
// values { data, expiresAt, savedAt }. A copy past its expiresAt is deleted
// when read. Sign-out, account switching and deletion drop the partition.
export const ANON_DAYS = 30;
export const partitionOf = (user) => (user ? `u:${user.id}` : "anon");
const range = (partition) => IDBKeyRange.bound(`${partition}|`, `${partition}|￿`);

export async function loadLocal(partition, key) {
  const rec = await withScans("readonly", (s) => s.get(`${partition}|${key}`));
  if (!rec?.data) return null;
  if (!(rec.expiresAt > Date.now())) {
    dropLocal(partition, key);
    return null;
  }
  return rec.data;
}

// Video stills belong to the live result only; they are not kept in the browser either.
export const withoutThumbs = (data) =>
  data?.groups
    ? { ...data, groups: Object.fromEntries(Object.entries(data.groups).map(([g, list]) => [g, list.map(({ thumb: _thumb, ...e }) => e)])) }
    : data;

// Save a copy and keep only the newest `keep` in this partition.
export const saveLocal = (partition, key, data, expiresAt, keep = 10) =>
  withScans("readwrite", (s) => {
    s.put({ data: withoutThumbs(data), expiresAt, savedAt: Date.now() }, `${partition}|${key}`);
    const keys = s.getAllKeys(range(partition));
    const recs = s.getAll(range(partition));
    recs.addEventListener("success", () => {
      const order = keys.result.map((k, i) => [k, recs.result[i].savedAt ?? 0]).toSorted((a, b) => b[1] - a[1]);
      for (const [k] of order.slice(keep)) s.delete(k);
    });
  });

export const dropLocal = (partition, key) =>
  withScans("readwrite", (s) => s.delete(key == null ? range(partition) : `${partition}|${key}`));

// Copies saved by the previous version (keyed by bare URL, no expiry) move
// into the signed-out partition with the standard expiry from their scan date.
export const migrateLegacyLocal = () =>
  withScans("readwrite", (s) => {
    const keys = s.getAllKeys();
    keys.addEventListener("success", () => {
      for (const old of keys.result.filter((k) => typeof k === "string" && !k.includes("|"))) {
        const get = s.get(old);
        get.addEventListener("success", () => {
          const scannedAt = Date.parse(get.result?.scannedAt);
          if (scannedAt) s.put({ data: get.result, expiresAt: scannedAt + ANON_DAYS * 86400000, savedAt: scannedAt }, `anon|${old}`);
          s.delete(old);
        });
      }
    });
  });

// Which account this browser last showed. A different one now means the
// old account's copies must go.
const USER_KEY = "sluicify:user";
export function switchLocalUser(user) {
  let last = null;
  try {
    last = localStorage.getItem(USER_KEY);
    if (user) localStorage.setItem(USER_KEY, user.id);
    else localStorage.removeItem(USER_KEY);
  } catch {
    // storage blocked: nothing was kept either
  }
  if (last && last !== user?.id) dropLocal(`u:${last}`);
}

// Signed-out recent scans live in this browser only, for ANON_DAYS.
const HISTORY_KEY = "sluicify:history";

export function loadHistory() {
  try {
    const cutoff = Date.now() - ANON_DAYS * 86400000;
    return (JSON.parse(localStorage.getItem(HISTORY_KEY)) ?? []).filter((h) => h.at > cutoff);
  } catch {
    return [];
  }
}

// item: { url, at, total, grade, trackers, thumb } — thumb is a small JPEG data URL.
export function pushHistory(item) {
  const next = [item, ...loadHistory().filter((h) => h.url !== item.url)].slice(0, 8);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // full or blocked: retry without thumbnails, then give up quietly
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next.map(({ thumb: _thumb, ...h }) => h)));
    } catch {
      // storage blocked (private mode); history just won't persist
    }
  }
  return next;
}

// Shrink a screenshot data URL to a small thumbnail for recent scans (~20 KB).
export function makeThumb(src, width = 360) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new window.Image(); // not the lucide "Image" icon imported above
    img.addEventListener("load", () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = Math.round((img.height / img.width) * width);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.6));
    });
    img.addEventListener("error", () => resolve(null));
    img.src = src;
  });
}

export function clearHistory() {
  dropLocal("anon");
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // ignore
  }
  return [];
}
