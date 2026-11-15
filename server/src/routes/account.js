import { Router } from "express";
import { countSessions, deleteUser, getUser, unlinkIdentity } from "../store/accounts.js";
import { MAX_SCANS, SETTINGS, exportAccount, readSettings, updateSettings } from "../store/scans.js";
import { SESSION_COOKIE, cookieOptions, requireUser } from "../auth/session.js";

export function accountRoutes({ db, providers, publicUrl, now }) {
  const router = Router();

  // Who's signed in (or null), and which sign-in buttons to show.
  router.get("/me", (req, res) => {
    const signIn = { available: publicUrl ? Object.keys(providers) : [] };
    const user = req.user && getUser(db, req.user.id);
    if (!user) return res.json({ user: null, signIn });
    res.json({
      user: {
        id: user.id,
        createdAt: user.created_at,
        identities: user.identities.map((i) => ({ provider: i.provider, label: i.label, linkedAt: i.created_at })),
        sessions: countSessions(db, user.id, now()),
        settings: readSettings(db, user.id),
        maxScans: MAX_SCANS,
      },
      settingsBounds: Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, { min: s.min, max: s.max }])),
      signIn,
    });
  });

  router.patch("/me/settings", requireUser, (req, res) => {
    res.json(updateSettings(db, req.user.id, req.body, now()));
  });

  router.get("/me/export", requireUser, (req, res) => {
    res.attachment("sluicify-account.json").json(exportAccount(db, req.user.id, now()));
  });

  router.delete("/me/identities/:provider", requireUser, (req, res) => {
    unlinkIdentity(db, req.user.id, req.params.provider);
    res.status(204).end();
  });

  // Deletes the account and, by cascade, its sign-ins, sessions, scans and
  // shares, in one statement. The page asks the person to type "delete" first.
  router.delete("/me", requireUser, (req, res) => {
    if (req.body?.confirm !== "delete") return res.status(400).json({ error: 'Send { "confirm": "delete" }' });
    deleteUser(db, req.user.id);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    console.log(JSON.stringify({ event: "account_deleted", user: req.user.id, ip: req.ip }));
    res.status(204).end();
  });

  return router;
}
