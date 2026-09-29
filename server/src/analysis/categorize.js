import { TRACKER_DOMAINS } from "./trackers.js";

export function categorize(entry) {
  const { hostname, pathname } = new URL(entry.url);
  const contentType = (entry.contentType ?? "").toLowerCase();

  if (
    TRACKER_DOMAINS.some(
      (domain) => hostname === domain || hostname.endsWith("." + domain),
    )
  ) {
    return "tracker";
  }
  if (
    /\.(m3u8|mpd)(\?|$)/i.test(entry.url) ||
    contentType.includes("mpegurl") ||
    contentType.includes("dash+xml") ||
    contentType.startsWith("video/") ||
    contentType.startsWith("audio/")
  ) {
    return "media";
  }
  if (
    entry.type === "xhr" ||
    entry.type === "fetch" ||
    contentType.includes("json")
  ) {
    return "api";
  }
  if (entry.type === "script") return "script";
  if (entry.type === "image" || contentType.startsWith("image/"))
    return "image";
  if (entry.type === "document") return "page";
  return "other";
}

export function groupEntries(entries) {
  const groups = {
    media: [],
    api: [],
    script: [],
    image: [],
    tracker: [],
    page: [],
    other: [],
  };
  for (const entry of entries) {
    groups[categorize(entry)].push(entry);
  }
  return groups;
}
