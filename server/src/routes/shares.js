import { Router } from "express";
import rateLimit from "express-rate-limit";
import { ipKey } from "../rateKey.js";
import { requireUser } from "../auth/session.js";
import { publicSnapshot } from "../analysis/publicSnapshot.js";
import { getScan, readSettings, SETTINGS, screenshotDataUrl } from "../store/scans.js";
import { parseScanName } from "../store/library.js";
import { createShare, deleteShare, listShares, renameShare, revokeShare, shareExpiry, shortenShare, updateShare, viewShare } from "../store/shares.js";

const ID = /^[A-Za-z0-9_-]{22}$/;
const DAY = 24 * 60 * 60 * 1000;

// Share links look like ${PUBLIC_URL}/s#<id>. The id sits in the fragment,
// which browsers never send to a server, so it stays out of request logs
// (ours and Cloudflare's) and Referer headers; the page posts it to /api/shared.
export function shareRoutes({ db, publicUrl, now }) {
  const router = Router();
  const link = (id) => `${publicUrl}/s#${id}`;
  const notFound = (res) => res.status(404).json({ error: "This scan was deleted or has expired" });

  // What the owner asked for: { hours?, screenshot?, showName? }.
  function options(req) {
    const { hours, screenshot = true, showName = false } = req.body ?? {};
    const { min, max } = SETTINGS.shareHours;
    const h = hours ?? readSettings(db, req.user.id).shareHours;
    if (!Number.isInteger(h) || h < min || h > max || typeof screenshot !== "boolean" || typeof showName !== "boolean") {
      throw Object.assign(new Error(`Send { hours: ${min}–${max}, screenshot: true|false, showName: true|false }`), { status: 400 });
    }
    return { hours: h, screenshot, showName };
  }

  // What a new link publishes, built from the saved scan.
  function prepare(req) {
    const scan = ID.test(req.params.id) && getScan(db, req.user.id, req.params.id, now());
    if (!scan) return null;
    const { hours, screenshot, showName } = options(req);
    // The name as it is now, frozen into this link; renaming later doesn't change it.
    const name = showName ? (db.prepare("SELECT display_name FROM users WHERE id = ?").get(req.user.id).display_name ?? null) : null;
    return {
      hours,
      snapshot: publicSnapshot(JSON.parse(scan.snapshot), { capturedAt: scan.captured_at, sharedBy: name }),
      screenshot: screenshot ? scan.screenshot : null,
      ...shareExpiry(scan.expires_at, hours, now()),
    };
  }

  router.post(
    "/scans/:id/shares",
    requireUser,
    rateLimit({
      windowMs: DAY,
      limit: 20,
      keyGenerator: (req) => `user:${req.user.id}`,
      message: { error: "That's 20 share links today. Try again tomorrow." },
    }),
    (req, res) => {
      if (!publicUrl) return res.status(503).json({ error: "Sharing needs PUBLIC_URL to be set" });
      const label = "name" in (req.body ?? {}) ? parseScanName(req.body.name) : { value: null };
      if (label.error) return res.status(400).json({ error: label.error });
      const p = prepare(req);
      if (!p) return notFound(res);
      const made = createShare(db, req.user.id, { scanId: req.params.id, ...p, name: label.value }, now());
      if (made.refused === "missing") return notFound(res);
      if (made.refused === "full") return res.status(409).json({ error: "You have 50 live share links. Revoke some first." });
      res.status(201).json({ id: made.id, url: link(made.id), expiresAt: made.expiresAt, clamped: made.clamped });
    },
  );

  router.get("/shares", requireUser, (req, res) => {
    res.json(
      listShares(db, req.user.id, now()).map((s) => ({
        id: s.id,
        scanId: s.scan_id,
        scanUrl: s.url,
        scanName: s.name,
        scanGroupId: s.group_id,
        name: s.link_name,
        scanExpiresAt: s.scan_expires_at,
        screenshot: Boolean(s.has_screenshot),
        screenshotAvailable: Boolean(s.scan_has_screenshot),
        showName: Boolean(s.shared_by),
        createdAt: s.created_at,
        expiresAt: s.expires_at,
        revokedAt: s.revoked_at,
        status: s.status,
        url: publicUrl ? link(s.id) : null,
      })),
    );
  });

  router.patch("/shares/:id", requireUser, rateLimit({ windowMs: 60 * 60 * 1000, limit: 300, keyGenerator: (req) => `user:${req.user.id}`, message: { error: "That's a lot of changes. Try again in a while." } }), (req, res) => {
    const body = req.body ?? {};
    const settings = "hours" in body || "screenshot" in body || "showName" in body;
    const label = "name" in body ? parseScanName(body.name) : null;
    if (label?.error) return res.status(400).json({ error: label.error });
    if (settings || label) {
      const { min, max } = SETTINGS.shareHours;
      const { hours, screenshot, showName } = body;
      if (
        (hours !== undefined && (!Number.isInteger(hours) || hours < min || hours > max)) ||
        (screenshot !== undefined && typeof screenshot !== "boolean") ||
        (showName !== undefined && typeof showName !== "boolean")
      ) {
        return res.status(400).json({ error: `Send { hours: ${min} to ${max}, screenshot: true|false, showName: true|false }` });
      }
      const ok = ID.test(req.params.id);
      let done = { id: req.params.id };
      if (settings) {
        const name = db.prepare("SELECT display_name FROM users WHERE id = ?").get(req.user.id)?.display_name ?? null;
        done = ok ? updateShare(db, req.user.id, req.params.id, { hours, screenshot, showName }, name, now()) : { refused: "missing" };
        if (done.refused === "missing") return res.status(404).json({ error: "No such link" });
        if (done.refused === "inactive") return res.status(409).json({ error: "This link has ended, so it can't be changed. Make a new one." });
      }
      if (label && !(ok && renameShare(db, req.user.id, req.params.id, label.value))) return res.status(404).json({ error: "No such link" });
      return res.json({ ...done, ...(label ? { name: label.value } : {}), url: link(req.params.id) });
    }
    const at = req.body?.expiresAt;
    if (!Number.isInteger(at) || !shortenShare(db, req.user.id, req.params.id, at, now())) {
      return res.status(400).json({ error: "A live link can only be made to expire sooner (and still in the future)" });
    }
    res.status(204).end();
  });

  router.post("/shares/:id/revoke", requireUser, (req, res) => {
    if (!revokeShare(db, req.user.id, req.params.id, now())) return res.status(404).json({ error: "No such live link" });
    res.status(204).end();
  });

  router.delete("/shares/:id", requireUser, (req, res) => {
    if (!deleteShare(db, req.user.id, req.params.id)) return res.status(404).json({ error: "No such link" });
    res.status(204).end();
  });

  // The public read. Never scans, never changes anything.
  router.post(
    "/shared",
    rateLimit({ windowMs: 60 * 1000, limit: 60, keyGenerator: (req) => ipKey(req.ip), message: { status: "busy", error: "Too many requests" } }),
    (req, res) => {
      res.set("X-Robots-Tag", "noindex, nofollow");
      const id = req.body?.id;
      if (typeof id !== "string" || !ID.test(id)) return res.status(400).json({ status: "invalid" });
      const share = viewShare(db, id, now());
      if (share.status === "missing") return res.status(404).json({ status: "missing" });
      if (share.status !== "active") return res.status(410).json({ status: share.status });
      res.json({ status: "active", share: { ...share.snapshot, screenshot: screenshotDataUrl(share.screenshot), expiresAt: share.expiresAt } });
    },
  );

  return router;
}
