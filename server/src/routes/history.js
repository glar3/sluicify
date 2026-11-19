import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireUser } from "../auth/session.js";
import {
  SORTS,
  createGroup,
  deleteGroup,
  hostsOf,
  libraryRows,
  listGroups,
  parseGroupName,
  parseScanName,
  queryLibrary,
  renameGroup,
  updateScanMeta,
} from "../store/library.js";
import { clearScans, deleteScan, getScan, listScans } from "../store/scans.js";
import { savedResponse } from "./scan.js";

const ID = /^[A-Za-z0-9_-]{22}$/;

// The signed-in person's own saved scans. Every query is scoped to their
// user id, so someone else's id answers exactly like a missing one (404).
// Reopening reads the saved copy: it never scans and never resets a clock.
export function historyRoutes({ db, now, bodies }) {
  const router = Router();
  router.use(["/scans", "/library", "/scan-groups"], requireUser);
  // Renaming, filing and group changes are cheap but still bounded per account.
  const writes = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 600,
    keyGenerator: (req) => `user:${req.user.id}`,
    message: { error: "That's a lot of changes. Try again in a while." },
  });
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
        name: s.name,
        groupId: s.group_id,
      })),
    );
  });

  // The My scans page: every filter runs over all of the account's saved scans, then one page is returned.
  router.get("/library", (req, res) => {
    const q = req.query;
    const int = (v) => (typeof v === "string" && /^\d{1,15}$/.test(v) ? Number(v) : null);
    const groups = listGroups(db, req.user.id);
    const group = typeof q.group === "string" && (q.group === "none" || ID.test(q.group)) ? q.group : "";
    const rows = libraryRows(db, req.user.id, now());
    const page = queryLibrary(
      rows,
      {
        q: typeof q.q === "string" ? q.q.slice(0, 200) : "",
        host: typeof q.host === "string" ? q.host.slice(0, 255) : "",
        group,
        sharing: q.sharing === "active",
        from: int(q.from),
        to: int(q.to),
        sort: SORTS.includes(q.sort) ? q.sort : "newest",
        offset: int(q.offset) ?? 0,
        limit: Math.min(int(q.limit) || 30, 100),
      },
      groups.map((g) => g.id),
    );
    res.json({
      total: page.total,
      saved: rows.length,
      groups,
      hosts: hostsOf(rows),
      items: page.items.map((r) => ({
        id: r.id,
        url: r.url,
        name: r.name,
        groupId: r.group_id,
        capturedAt: r.captured_at,
        expiresAt: r.expires_at,
        shares: r.shares,
        hasScreenshot: Boolean(r.has_screenshot),
      })),
    });
  });

  router.get("/scan-groups", (req, res) => res.json(listGroups(db, req.user.id)));

  router.post("/scan-groups", writes, (req, res) => {
    const name = parseGroupName(req.body?.name);
    if (name.error) return res.status(400).json({ error: name.error });
    const made = createGroup(db, req.user.id, name.value, now());
    if (made.refused === "full") return res.status(409).json({ error: "That's the most groups you can have. Delete one first." });
    if (made.refused === "taken") return res.status(409).json({ error: "You already have a group with that name." });
    res.status(201).json(made);
  });

  router.patch("/scan-groups/:id", writes, (req, res) => {
    const name = parseGroupName(req.body?.name);
    if (name.error) return res.status(400).json({ error: name.error });
    const done = ID.test(req.params.id) ? renameGroup(db, req.user.id, req.params.id, name.value) : { refused: "missing" };
    if (done.refused === "missing") return res.status(404).json({ error: "No such group" });
    if (done.refused === "taken") return res.status(409).json({ error: "You already have a group with that name." });
    res.json(done);
  });

  // The group goes; its scans stay, ungrouped.
  router.delete("/scan-groups/:id", writes, (req, res) => {
    const done = ID.test(req.params.id) && deleteGroup(db, req.user.id, req.params.id);
    if (!done) return res.status(404).json({ error: "No such group" });
    res.json(done);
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

  // Private name and group. Nothing here touches the scan's data, address or deletion date.
  router.patch("/scans/:id", writes, (req, res) => {
    const body = req.body ?? {};
    const patch = {};
    if ("name" in body) {
      const name = parseScanName(body.name);
      if (name.error) return res.status(400).json({ error: name.error });
      patch.name = name.value;
    }
    if ("groupId" in body) {
      if (body.groupId !== null && !(typeof body.groupId === "string" && ID.test(body.groupId))) return res.status(400).json({ error: "Pick a group, or none." });
      patch.groupId = body.groupId;
    }
    if (!Object.keys(patch).length) return res.status(400).json({ error: "Send { name } or { groupId }" });
    const done = ID.test(req.params.id) ? updateScanMeta(db, req.user.id, req.params.id, patch, now()) : { refused: "scan" };
    if (done.refused === "scan") return notFound(res);
    if (done.refused === "group") return res.status(404).json({ error: "No such group" });
    res.status(204).end();
  });

  router.delete("/scans/:id", (req, res) => {
    if (!deleteScan(db, req.user.id, req.params.id)) return notFound(res);
    bodies?.deleteScan(req.params.id); // its saved responses go with it, and a scan still finishing saves none
    res.status(204).end();
  });

  router.delete("/scans", (req, res) => {
    if (req.body?.confirm !== "clear") return res.status(400).json({ error: 'Send { "confirm": "clear" }' });
    const deleted = clearScans(db, req.user.id);
    bodies?.deleteUser(req.user.id); // every saved response of this account
    res.json({ deleted });
  });

  return router;
}
