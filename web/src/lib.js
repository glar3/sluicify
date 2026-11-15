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

export function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// Only real web links may be opened; anything else (data:, blob:) is shown, not linked.
export const safeHref = (url) => (/^https?:\/\//i.test(url) ? url : undefined);

export const SORTS = {
  order: { label: "Load order", fn: (a, b) => a.id - b.id },
  size: { label: "Largest first", fn: (a, b) => (b.size ?? -1) - (a.size ?? -1) },
  problems: { label: "Problems first", fn: (a, b) => Number(isProblem(b)) - Number(isProblem(a)) || a.id - b.id },
  host: { label: "By domain", fn: (a, b) => hostOf(a.url).localeCompare(hostOf(b.url)) || a.id - b.id },
};

// Failed, blocked, or an error status. Cancelled requests (ERR_ABORTED) are normal page behaviour.
export function isProblem(e) {
  if (e.blocked) return true;
  if (e.status == null) return Boolean(e.error) && !e.error.includes("ERR_ABORTED");
  return e.status >= 400;
}

export function timeAgo(iso) {
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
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
  if (status == null) return "text-zinc-500 bg-zinc-500/10";
  if (status < 300) return "text-emerald-300 bg-emerald-400/10";
  if (status < 400) return "text-sky-300 bg-sky-400/10";
  return "text-rose-300 bg-rose-400/10";
}

export function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// The last scan + view state for this tab (sessionStorage), so a refresh
// doesn't rescan or reset. The big result is saved once; the small UI state on
// every change.
const SCAN_KEY = "sluicify:scan";
const UI_KEY = "sluicify:ui";

function read(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch {
    return null;
  }
}
function write(key, value) {
  try {
    if (value == null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // too big or storage blocked: a refresh will just rescan
  }
}

export const loadSession = () => ({ scan: read(SCAN_KEY), ui: read(UI_KEY) });
export const saveScan = (scan) => write(SCAN_KEY, scan);
export const saveUi = (ui) => write(UI_KEY, ui);
export const clearSession = () => {
  write(SCAN_KEY, null);
  write(UI_KEY, null);
};

// Recent scans live in this browser only.
const HISTORY_KEY = "sluicify:history";

export function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) ?? [];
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
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // ignore
  }
  return [];
}
