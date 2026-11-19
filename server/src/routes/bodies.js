import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireUser } from "../auth/session.js";
import { getScan } from "../store/scans.js";

const ID = /^[A-Za-z0-9_-]{22}$/;
const SEQ = /^\d{1,3}$/;

// The owner's own saved response text for a scan (fixture-only test facility). Mounted only when the facility is on.
//
//   GET    /api/scans/:id/responses          what is saved: address, type, size, hash, expiry (never the text)
//   GET    /api/scans/:id/responses/:seq     the text itself
//   DELETE /api/scans/:id/responses          delete this scan's saved responses (the scan stays)
//
// Every query is scoped to the signed-in account and to a scan it owns, so anyone else's id, a deleted scan, an expired
// body and a missing one all answer the same 404. There is no public or shared equivalent.
//
// The text is attacker-controlled content (it came from a website). It is only ever sent as plain text, with headers that
// forbid sniffing it into anything else, forbid every resource and script, and forbid caching and framing. The
// application's own pages never put it in the DOM as markup (there is no viewer in this build).
export function bodyRoutes({ db, bodies, now }) {
  const router = Router();
  router.use("/scans/:id/responses", requireUser);
  const limited = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 600,
    keyGenerator: (req) => `user:${req.user.id}`,
    message: { error: "That's a lot of requests. Try again in a while." },
  });
  router.use("/scans/:id/responses", limited);
  const notFound = (res) => res.status(404).json({ error: "Not found" });
  const owned = (req) => ID.test(req.params.id) && getScan(db, req.user.id, req.params.id, now());

  router.get("/scans/:id/responses", (req, res) => {
    if (!owned(req)) return notFound(res);
    // What happened to this scan's capture (state, counts, reasons, addresses) and what is saved. Never any text.
    const r = bodies.report(req.user.id, req.params.id);
    res.json({
      requested: r.requested,
      state: r.state, // none | captured | skipped | disabled | unavailable | expired | deleted
      reason: r.reason,
      saved: r.saved,
      bytes: r.bytes,
      expiresAt: r.expiresAt,
      skipped: r.skipped,
      requests: r.requests, // { url, reason } for scripts and stylesheets that were seen but not kept
      items: r.items.map((b) => ({ seq: b.seq, url: b.url, type: b.type, mime: b.mime, bytes: b.bytes, textSha256: b.textSha256, expiresAt: b.expiresAt })),
      note: "Text as decoded by the scanner's browser, not the bytes on the wire. textSha256 is a hash of that decoded UTF-8 text.",
    });
  });

  router.get("/scans/:id/responses/:seq", (req, res) => {
    if (!owned(req) || !SEQ.test(req.params.seq)) return notFound(res);
    const hit = bodies.read(req.user.id, req.params.id, Number(req.params.seq));
    if (!hit) return notFound(res);
    res
      .set({
        "Content-Type": "text/plain; charset=utf-8", // whatever the original type was
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Disposition": req.query.download === "1" ? `attachment; filename="response-${hit.meta.seq}.txt"` : "inline",
        "X-Sluicify-Text-Sha256": hit.meta.textSha256,
      })
      .send(hit.text);
  });

  router.delete("/scans/:id/responses", (req, res) => {
    if (!owned(req)) return notFound(res);
    bodies.deleteBodies(req.user.id, req.params.id);
    res.status(204).end();
  });

  return router;
}
