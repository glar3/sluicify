import { isRealCaptureUrl, keepAllowed } from "../scanner/captureBoundary.js";
import { redactUrl } from "../analysis/redact.js";
import { ledgerOf, record } from "../ledger.js";
import { createDecisionView } from "./decisions.js";
import { openKeyRing } from "./keyRing.js";
import { openBodyStore } from "./store.js";

// The app's side of response-text capture (V1a). Everything the routes and the scan path need, in one place, so that
// "may this be kept?" is answered here and nowhere else:
//
//   - the deployment must be in synthetic or real mode (otherwise this object does not exist at all);
//   - synthetic: the scan's target AND each body's own URL must be fixture hosts (the app's own list; the scanner has its own);
//   - real: each body's own URL must be an ordinary public web address (captureBoundary.js), checked again here because
//     the scanner is not trusted to have kept to it; the target also passes validateUrl, with DNS, after this;
//   - the scan must still exist, be the owner's, and the account must not be pending deletion;
//   - the key ring must be usable: if not, nothing is saved, and the scan itself (its requests, cookies and verdict) is
//     saved exactly as it would be without capture;
//   - quotas, the global cap and deletion tombstones are applied inside the store's own transaction.

const DAY = 24 * 60 * 60 * 1000;

export function createBodyService({ config, db, now = Date.now, ring, store }) {
  const mode = config.bodies.mode === "real" ? "real" : "synthetic";
  const policy = { mode, hosts: config.bodies.fixtureHosts };
  const own = !ring;
  ring ??= openKeyRing({ dir: config.bodies.keyDir, now });
  // With a decision ledger attached, the body store obeys it on every read and every sweep (see decisions.js).
  const ledger = ledgerOf(db);
  const view = ledger ? createDecisionView(ledger) : null;
  store ??= openBodyStore({ dir: config.bodies.storeDir, ring, now, globalBytes: config.bodies.globalMaxBytes, blocked: view ? view.blocked : undefined });

  const scanExists = (scanId, userId) =>
    Boolean(
      db
        .prepare("SELECT 1 FROM scans s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.user_id = ? AND s.expires_at > ? AND u.deleted_at IS NULL")
        .get(scanId, userId, now()),
    );

  const service = {
    mode,
    ring,
    store,
    // May a scan of this address ask to keep responses? (Either way validateUrl still runs on it afterwards.)
    allowsTarget: (rawUrl) => (mode === "real" ? isRealCaptureUrl(rawUrl) : keepAllowed(policy, rawUrl)),
    // Can bodies be saved right now? (The key ring is the only moving part.)
    ready: () => ring.status().ok,
    unavailableReason: () => ring.status().reason,

    // Called after the scan itself has been saved. `bodies` and `bodiesStatus` are the validated capture's. Returns the
    // summary the live response carries: counts and reasons, never any text. Also records what happened (metadata only)
    // so the viewer can say "captured", "skipped because ...", "unavailable" or "expired" later.
    saveFromScan({ userId, scanId, bodies, bodiesStatus }) {
      const requests = (bodiesStatus?.requests ?? []).slice(0, 200).map((r) => ({ url: redactUrl(r.url), reason: r.reason }));
      const persist = (summary) => {
        try {
          store.recordCapture({ userId, scanId, state: summary.state, reason: summary.reason ?? null, saved: summary.saved, bytes: summary.bytes, expiresAt: summary.expiresAt, skipped: summary.skipped, requests });
        } catch {
          // the answer still says what happened; the viewer will simply have no record
        }
        return summary;
      };
      const summary = (state, extra = {}) => ({ requested: true, state, saved: 0, bytes: 0, expiresAt: null, skipped: {}, ...extra });
      if (bodiesStatus?.state !== "captured") return persist(summary("disabled", { reason: bodiesStatus?.reason ?? "scanner-off" }));
      if (!ring.status().ok) return persist(summary("unavailable", { reason: "key-unavailable" }));
      const skipped = { ...(bodiesStatus.skipped ?? {}) };
      const bump = (r, n = 1) => (skipped[r] = (skipped[r] ?? 0) + n);
      const allowed = [];
      for (const b of bodies ?? []) {
        // The scanner is not trusted to have kept to its own rule: the app checks every body's own address again.
        if (!keepAllowed(policy, b.url)) {
          bump("host-not-allowed");
          // and say so per request, so the viewer can give the reason instead of "not reported" (address and reason only)
          if (requests.length < 200) requests.push({ url: redactUrl(b.url), reason: "host-not-allowed" });
        } else allowed.push({ ...b, url: redactUrl(b.url) });
      }
      if (!allowed.length) return persist(summary("none", { skipped }));
      if (!scanExists(scanId, userId)) {
        bump("scan-gone", allowed.length);
        return summary("none", { skipped }); // the scan is gone: no record is kept either
      }
      let out;
      try {
        out = store.saveBodies({ userId, scanId, bodies: allowed });
      } catch (err) {
        if (err?.code === "key_unavailable") return persist(summary("unavailable", { reason: "key-unavailable", skipped }));
        console.error(JSON.stringify({ event: "bodies_save_failed", error: String(err?.message).slice(0, 120) }));
        return persist(summary("unavailable", { reason: "store-error", skipped }));
      }
      for (const [k, v] of Object.entries(out.skipped)) bump(k, v);
      const bytes = out.saved.reduce((n, b) => n + b.bytes, 0);
      return persist(summary(out.saved.length ? "saved" : "none", { saved: out.saved.length, bytes, expiresAt: out.saved[0]?.expiresAt ?? null, skipped }));
    },

    // A scan that asked to keep responses but could not even try (the keys are unusable): recorded and summarised.
    noteUnavailable(userId, scanId, reason) {
      const summary = { requested: true, state: "unavailable", reason, saved: 0, bytes: 0, expiresAt: null, skipped: {} };
      try {
        store.recordCapture({ userId, scanId, state: "unavailable", reason, skipped: {}, requests: [] });
      } catch {
        // see saveFromScan
      }
      return summary;
    },

    // What the viewer needs about one scan: the state, the counts and reasons, the addresses and what is saved (never text).
    report(userId, scanId) {
      const c = store.getCapture(userId, scanId);
      if (!c) return { requested: false, state: "none", reason: null, saved: 0, bytes: 0, expiresAt: null, skipped: {}, requests: [], items: [] };
      const items = store.list(userId, scanId);
      let state = c.state;
      let reason = c.reason;
      if (c.state === "saved") {
        if (c.expired) state = "expired";
        else if (!items.length) [state, reason] = ["unavailable", "key-unavailable"];
        else state = "captured";
      } else if (c.state === "none") state = "skipped";
      return { requested: true, state, reason, saved: c.saved, bytes: c.bytes, expiresAt: c.expiresAt, skipped: c.skipped, requests: c.requests, items };
    },

    list: (userId, scanId) => store.list(userId, scanId),
    read: (userId, scanId, seq) => store.read(userId, scanId, seq),
    // The decision is written to the ledger FIRST, then carried out: a crash in between leaves a recorded deletion for the
    // next start-up to finish, never a deletion the ledger does not know about (which a restored old copy could undo).
    deleteBodies(userId, scanId) {
      try {
        record(db, "bodies_deleted", scanId);
      } catch (err) {
        console.error(JSON.stringify({ event: "ledger_write_failed", error: String(err?.message).slice(0, 120) })); // the deletion still happens
      }
      return store.deleteBodies(userId, scanId);
    },
    deleteScan: (scanId) => store.deleteScan(scanId),
    deleteUser: (userId, opts) => store.deleteUser(userId, opts),

    // Expired, orphaned, unreadable and clock-skewed bodies gone, the key ring rotated, the log truncated.
    sweep() {
      ring.rotate(now());
      return store.sweep({ scanExists });
    },
    // The decision ledger says the database is out of step (restored? ledger missing?): bodies are ephemeral, so the
    // fail-closed answer is to hold none.
    failClosed() {
      const n = store.purgeAll();
      if (n) console.error(JSON.stringify({ event: "bodies_purged", reason: "recovery", bodies: n }));
      return n;
    },
    // Startup sweep, then hourly. While the database is locked nothing is kept at all.
    startMaintenance(isLocked = () => null) {
      const run = () => {
        try {
          if (isLocked()) return void service.failClosed();
          const r = service.sweep();
          console.log(JSON.stringify({ event: "bodies_maintenance", ...r }));
        } catch (err) {
          console.error(JSON.stringify({ event: "bodies_maintenance_failed", error: String(err?.message).slice(0, 120) }));
        }
      };
      run();
      const timer = setInterval(run, 60 * 60 * 1000);
      timer.unref();
      return () => clearInterval(timer);
    },
    close() {
      store.close();
      if (own) ring.close();
    },
    ttlMs: DAY,
  };
  return service;
}
