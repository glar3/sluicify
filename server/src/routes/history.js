import { Router } from "express";
import { requireUser } from "../auth/session.js";
import { clearScans, deleteScan, getScan, listScans } from "../store/scans.js";
import { savedResponse } from "./scan.js";

const ID = /^[A-Za-z0-9_-]{22}$/;

// The signed-in person's own saved scans. Every query is scoped to their
// user id, so someone else's id answers exactly like a missing one (404).
// Reopening reads the saved copy: it never scans and never resets a clock.
export function historyRoutes({ db, now }) {
  const router = Router();
  router.use("/scans", requireUser);
  const notFound = (res) => res.status(404).json({ error: "This scan was deleted or has expired" });

  router.get("/scans", (req, res) => {
    res.json(
      listScans(db, req.user.id, now()).map((s) => ({
        id: s.id,
        url: s.url,
        grade: s.grade,
        total: s.total,
        trackers: s.trackers,
        capturedAt: s.captured_at,
        expiresAt: s.expires_at,
        freshUntil: s.captured_at + s.fresh_seconds * 1000,
        shares: s.shares,
      })),
    );
  });

  router.get("/scans/:id", (req, res) => {
    const row = ID.test(req.params.id) && getScan(db, req.user.id, req.params.id, now());
    if (!row) return notFound(res);
    res.json(savedResponse(row));
  });

  router.get("/scans/:id/screenshot", (req, res) => {
    const row = ID.test(req.params.id) && getScan(db, req.user.id, req.params.id, now());
    if (!row?.screenshot) return res.status(404).end();
    res.type("image/jpeg").send(Buffer.from(row.screenshot));
  });

  router.delete("/scans/:id", (req, res) => {
    if (!deleteScan(db, req.user.id, req.params.id)) return notFound(res);
    res.status(204).end();
  });

  router.delete("/scans", (req, res) => {
    if (req.body?.confirm !== "clear") return res.status(400).json({ error: 'Send { "confirm": "clear" }' });
    res.json({ deleted: clearScans(db, req.user.id) });
  });

  return router;
}
