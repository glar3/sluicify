import { findSession } from "../store/accounts.js";

export const SESSION_COOKIE = "__Host-sluicify_session";
export const FLOW_COOKIE = "__Host-sluicify_flow";

// __Host- cookies must be Secure, Path=/ and have no Domain. Browsers accept
// Secure cookies on http://localhost, so this works in local development too.
export const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" };

export function parseCookies(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// Sets req.user = { id } when the request carries a live session.
export function loadSession(db, now) {
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const session = findSession(db, token, now());
    if (session) {
      req.user = { id: session.userId, signedInAt: session.createdAt };
      req.sessionToken = token;
    }
    next();
  };
}

export function requireUser(req, res, next) {
  if (req.user) return next();
  res.status(401).json({ error: "Sign in first" });
}

// CSRF: a signed-in change must come from our own pages, as JSON. Browsers
// always send Origin on cross-site and same-site POST/PATCH/DELETE fetches;
// SameSite=Lax on the session cookie is a second layer.
export function sameOriginWrites(publicOrigin) {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !req.user) return next();
    if (publicOrigin && req.get("origin") === publicOrigin && req.is("application/json")) return next();
    const where = publicOrigin ? ` Open Sluicify at ${publicOrigin}.` : "";
    res.status(403).json({ error: `Refused: this request didn't come from Sluicify's own page.${where}` });
  };
}
