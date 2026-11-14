import { siteOf } from "./site.js";

const MAX_COOKIES = 500;

// Turn the browser's cookie jar into a safe summary for the client.
// Values are dropped here and never leave the server: they can be session
// tokens or IDs. `site` is the scanned page's registrable domain.
export function summarizeCookies(raw, site) {
  return raw
    .slice(0, MAX_COOKIES)
    .map((c) => {
      const host = String(c.domain ?? "").replace(/^\./, "");
      return {
        name: String(c.name ?? ""),
        domain: host,
        path: c.path ?? "/",
        // Unix seconds, or null for a session cookie (deleted when the browser closes).
        expires: typeof c.expires === "number" && c.expires > 0 ? c.expires : null,
        httpOnly: Boolean(c.httpOnly),
        secure: Boolean(c.secure),
        sameSite: c.sameSite ?? null,
        thirdParty: siteOf(`https://${host}/`) !== site,
      };
    })
    .sort((a, b) => Number(b.thirdParty) - Number(a.thirdParty) || a.domain.localeCompare(b.domain));
}
