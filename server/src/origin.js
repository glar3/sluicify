// Invalid values are ignored rather than published.
// The site's own origin: https, or http on localhost for development. Sign-in
// callbacks and share links are built from it, never from the Host header.
export function originOf(v) {
  try {
    const url = new URL(v);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}
