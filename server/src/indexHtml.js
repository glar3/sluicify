// The web app's index.html, with its social-sharing block filled in or removed.
// The block sits between <!--social--> and <!--/social--> and uses __ORIGIN__ and
// __PAGE_URL__. It needs the site's real address (PUBLIC_URL): link previews need absolute
// URLs, so without one the block is dropped. Shared-scan pages never get one.
// The page address comes from the request (`/settings/:tab` is whatever the visitor typed), so it is escaped for the HTML
// attributes it lands in. A browser percent-encodes quotes and angle brackets in a path, but another client need not.
const ATTR = { "&": "&amp;", '"': "&quot;", "'": "&#39;", "<": "&lt;", ">": "&gt;" };
const escapeAttr = (s) => s.replace(/[&"'<>]/g, (c) => ATTR[c]);

export function renderIndex(html, { origin, path = "/", social = true }) {
  const block = /[ \t]*<!--social-->([\s\S]*?)<!--\/social-->\r?\n?/;
  if (!origin || !social) return html.replace(block, "");
  const page = escapeAttr(origin + (path === "/" ? "/" : path.replace(/\/+$/, "")));
  return html.replace(block, (_all, inner) => inner.replaceAll("__ORIGIN__", escapeAttr(origin)).replaceAll("__PAGE_URL__", page));
}
