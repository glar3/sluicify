import { Router } from "express";
import rateLimit from "express-rate-limit";
import { ipKey } from "../rateKey.js";
import * as oidc from "openid-client";
import {
  Conflict,
  FLOW_MS,
  SESSION_ABSOLUTE_MS,
  consumeFlow,
  createFlow,
  createSession,
  deleteSession,
  deleteUserSessions,
  linkIdentity,
  randomToken,
  signInIdentity,
} from "../store/accounts.js";
import { FLOW_COOKIE, SESSION_COOKIE, cookieOptions, parseCookies, requireUser } from "./session.js";
import { RECENT_SIGN_IN_MS, restoreIfPending } from "../store/profile.js";

// Where a sign-in may send someone back to: our own pages only, never another
// site (no //host, no backslashes, no scheme).
const RETURN_PATHS = /^\/(settings(\/[a-z-]{1,20})?|history|shares|account)$/;
const safeReturn = (v) => (typeof v === "string" && RETURN_PATHS.test(v) ? v : null);

// /auth/:provider/start → provider → /auth/:provider/callback → session cookie.
// Every URL we hand out is built from PUBLIC_URL, never from the Host header.
export function authRoutes({ db, providers, publicUrl, now }) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => ipKey(req.ip),
    message: { error: "Too many sign-in attempts, try again in a few minutes" },
  });
  const redirectUri = (name) => `${publicUrl}/auth/${name}/callback`;
  const log = (event, fields) => console.log(JSON.stringify({ event, ...fields }));

  router.get("/:provider/start", limiter, async (req, res, next) => {
    const name = req.params.provider;
    const provider = providers[name];
    if (!provider || !publicUrl) return res.redirect(303, "/?signin=unavailable");
    const purpose = req.query.purpose === "link" ? "link" : "login";
    if (purpose === "link" && !req.user) return res.redirect(303, "/?signin=failed");
    // Adding a sign-in method can lock the owner out, so it needs a recent sign-in, like deleting.
    if (purpose === "link" && now() - req.user.signedInAt >= RECENT_SIGN_IN_MS) return res.redirect(303, "/settings/security?link=recent");
    try {
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const browser = randomToken();
      const url = await provider.start({
        redirectUri: redirectUri(name),
        state,
        nonce,
        codeChallenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
      });
      createFlow(
        db,
        { state, browser, provider: name, purpose, linkUserId: req.user?.id, codeVerifier, nonce, returnTo: safeReturn(req.query.then) },
        now(),
      );
      res.cookie(FLOW_COOKIE, browser, { ...cookieOptions, maxAge: FLOW_MS });
      res.redirect(303, url.href);
    } catch (err) {
      log("sign_in_unavailable", { provider: name, error: err.message });
      next(Object.assign(new Error("Sign-in is unavailable right now"), { status: 503 }));
    }
  });

  router.get("/:provider/callback", limiter, async (req, res) => {
    const name = req.params.provider;
    const provider = providers[name];
    res.clearCookie(FLOW_COOKIE, cookieOptions);
    if (req.query.error) return res.redirect(303, "/?signin=cancelled");

    const state = typeof req.query.state === "string" ? req.query.state : "";
    const browser = parseCookies(req.headers.cookie)[FLOW_COOKIE];
    const flow = provider && consumeFlow(db, { state, browser, provider: name }, now());
    if (!flow) {
      log("sign_in_failed", { provider: name, reason: "flow", ip: req.ip });
      return res.redirect(303, "/?signin=failed");
    }

    try {
      const who = await provider.finish({
        callbackUrl: new URL(req.originalUrl, publicUrl),
        redirectUri: redirectUri(name),
        state,
        nonce: flow.nonce,
        codeVerifier: flow.code_verifier,
      });
      const identity = { provider: name, providerUserId: who.id, label: who.label };

      if (flow.purpose === "link") {
        if (!req.user || req.user.id !== flow.link_user_id) return res.redirect(303, "/settings/security?link=failed");
        linkIdentity(db, req.user.id, identity, now());
        log("identity_linked", { provider: name, user: req.user.id, ip: req.ip });
        return res.redirect(303, "/settings/security?link=ok");
      }

      const { userId, created } = signInIdentity(db, identity, now());
      const restored = restoreIfPending(db, userId); // signed in during the recovery window
      if (req.sessionToken) deleteSession(db, req.sessionToken); // a fresh session at every sign-in
      res.cookie(SESSION_COOKIE, createSession(db, userId, now()), { ...cookieOptions, maxAge: SESSION_ABSOLUTE_MS });
      log("sign_in", { provider: name, user: userId, created, restored, ip: req.ip });
      if (restored) return res.redirect(303, "/?signin=restored");
      res.redirect(303, safeReturn(flow.return_to) ?? "/?signin=ok");
    } catch (err) {
      if (err instanceof Conflict) {
        log("identity_link_refused", { provider: name, user: req.user?.id, ip: req.ip });
        return res.redirect(303, "/settings/security?link=taken");
      }
      log("sign_in_failed", { provider: name, reason: err.code ?? err.message, ip: req.ip });
      res.redirect(303, "/?signin=failed");
    }
  });

  router.post("/logout", (req, res) => {
    if (req.sessionToken) deleteSession(db, req.sessionToken);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.status(204).end();
  });

  router.post("/logout-all", requireUser, (req, res) => {
    deleteUserSessions(db, req.user.id);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    log("sign_out_everywhere", { user: req.user.id, ip: req.ip });
    res.status(204).end();
  });

  return router;
}
