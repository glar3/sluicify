// Stream chunks (HLS .ts / DASH .m4s). Kept apart from "media" so the
// playable playlists aren't buried under dozens of segments.
function isSegment(pathname, contentType) {
  if (contentType.includes("mp2t") || contentType.includes("iso.segment")) return true;
  return /\.(ts|m4s)$/i.test(pathname) && !contentType.includes("javascript");
}

export function categorize(entry) {
  const { hostname, pathname } = new URL(entry.url);
  const contentType = (entry.contentType ?? "").toLowerCase();

  // `tracker` is set by the scan route, which knows which page this is on.
  if (entry.tracker) return "tracker";
  if (isSegment(pathname, contentType)) return "segment";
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
    segment: [],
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
