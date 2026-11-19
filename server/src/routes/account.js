import { Router } from "express";
import rateLimit from "express-rate-limit";
import { countSessions, deleteUser, getUser, unlinkIdentity } from "../store/accounts.js";
import { MAX_SCANS, SETTINGS, exportAccount, readSettings, updateSettings } from "../store/scans.js";
import {
  RECENT_SIGN_IN_MS,
  deletePreview,
  readOnboarding,
  readPrefs,
  saveOnboarding,
  scheduleDeletion,
  setDisplayName,
  updatePrefs,
} from "../store/profile.js";
import { SESSION_COOKIE, cookieOptions, requireUser } from "../auth/session.js";

const DAY = 24 * 60 * 60 * 1000;

export function accountRoutes({ db, providers, publicUrl, now, bodies }) {
  const router = Router();
  const log = (event, fields) => console.log(JSON.stringify({ event, ...fields }));

  // Who's signed in (or null), and which sign-in buttons to show.
  router.get("/me", (req, res) => {
    // origin: the one address sign-in and share links are built for; the app warns when it is opened elsewhere.
    const signIn = { available: publicUrl ? Object.keys(providers) : [], origin: publicUrl ?? null };
    const user = req.user && getUser(db, req.user.id);
    if (!user) return res.json({ user: null, signIn });
    res.json({
      user: {
        id: user.id,
        createdAt: user.created_at,
        displayName: user.display_name,
        identities: user.identities.map((i) => ({ provider: i.provider, label: i.label, linkedAt: i.created_at })),
        sessions: countSessions(db, user.id, now()),
        signedInAt: req.user.signedInAt,
        settings: readSettings(db, user.id),
        prefs: readPrefs(db, user.id),
        onboarding: readOnboarding(db, user.id),
        maxScans: MAX_SCANS,
      },
      settingsBounds: Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, { min: s.min, max: s.max }])),
      signIn,
    });
  });

  router.patch("/me/settings", requireUser, (req, res) => {
    res.json(updateSettings(db, req.user.id, req.body, now()));
  });

  router.patch(
    "/me/profile",
    requireUser,
    rateLimit({ windowMs: DAY, limit: 10, keyGenerator: (req) => `user:${req.user.id}`, message: { error: "That's 10 name changes today" } }),
    (req, res) => {
      if (!req.body || !("displayName" in req.body)) return res.status(400).json({ error: "Send { displayName }" });
      res.json({ displayName: setDisplayName(db, req.user.id, req.body.displayName) });
    },
  );

  router.patch("/me/prefs", requireUser, (req, res) => {
    res.json(updatePrefs(db, req.user.id, req.body));
  });

  router.put("/me/onboarding", requireUser, (req, res) => {
    res.json(saveOnboarding(db, req.user.id, req.body, now()));
  });

  router.get("/me/export", requireUser, (req, res) => {
    res.attachment("sluicify-account.json").json(exportAccount(db, req.user.id, now()));
  });

  // Removing a sign-in method needs a recent sign-in, like deleting the account: a stolen
  // session must not be able to swap the owner's sign-ins for its own.
  router.delete("/me/identities/:provider", requireUser, (req, res) => {
    if (now() - req.user.signedInAt >= RECENT_SIGN_IN_MS) {
      return res.status(403).json({ error: "Sign in again to remove a sign-in method", reauth: true });
    }
    unlinkIdentity(db, req.user.id, req.params.provider);
    res.status(204).end();
  });

  // What deleting would remove, in the person's own numbers.
  router.get("/me/delete-preview", requireUser, (req, res) => {
    res.json({
      ...deletePreview(db, req.user.id, now()),
      recentSignIn: now() - req.user.signedInAt < RECENT_SIGN_IN_MS,
    });
  });

  // Delete the account: typed confirmation, and a sign-in in the last 10
  // minutes (so a forgotten open session can't be used to wipe someone's
  // account). { recoverable: true } keeps it restorable for 7 days; otherwise
  // it's deleted now, by cascade, in one statement.
  router.delete("/me", requireUser, (req, res) => {
    if (req.body?.confirm !== "delete") return res.status(400).json({ error: 'Send { "confirm": "delete" }' });
    if (now() - req.user.signedInAt >= RECENT_SIGN_IN_MS) {
      return res.status(403).json({ error: "Sign in again to confirm it's you", reauth: true });
    }
    const recoverable = req.body.recoverable === true;
    bodies?.deleteUser(req.user.id, { permanent: !recoverable }); // saved responses go at once; a permanent deletion also blocks a scan still finishing
    if (recoverable) scheduleDeletion(db, req.user.id, now());
    else deleteUser(db, req.user.id);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    log("account_deleted", { user: req.user.id, recoverable, ip: req.ip });
    res.status(204).end();
  });

  return router;
}
