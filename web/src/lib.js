import {
  Braces,
  Code2,
  FileText,
  Film,
  Image,
  LayoutList,
  Radar,
  Shapes,
} from "lucide-react";

export const GROUPS = [
  { key: "all", label: "All", icon: LayoutList },
  { key: "media", label: "Media", icon: Film },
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

// ponytail: last two labels, wrong for co.uk-style suffixes; use a public-suffix list if it matters.
export function baseDomain(host) {
  return host.split(".").slice(-2).join(".");
}

export function formatBytes(n) {
  if (n == null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

export function previewKind(entry) {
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

// Recent scans live in this browser only.
const HISTORY_KEY = "sluicify:history";

export function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) ?? [];
  } catch {
    return [];
  }
}

export function pushHistory(item) {
  const next = [item, ...loadHistory().filter((h) => h.url !== item.url)].slice(0, 8);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // storage blocked (private mode); history just won't persist
  }
  return next;
}

export function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // ignore
  }
  return [];
}
