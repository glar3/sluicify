import { hostOfUrl, isFixtureHost } from "../scanner/captureBoundary.js";
import { redactUrl } from "../analysis/redact.js";
import { openKeyRing } from "./keyRing.js";
import { openBodyStore } from "./store.js";

// The app's side of response-text capture (V1a). Everything the routes and the scan path need, in one place, so that
// "may this be kept?" is answered here and nowhere else:
//
//   - the deployment must be in synthetic mode (otherwise this object does not exist at all);
//   - the scan's target AND each body's own URL must be fixture hosts (the app's own list; the scanner has its own);
//   - the scan must still exist, be the owner's, and the account must not be pending deletion;
//   - the key ring must be usable: if not, nothing is saved, and the scan itself (its requests, cookies and verdict) is
//     saved exactly as it would be without capture;
//   - quotas, the global cap and deletion tombstones are applied inside the store's own transaction.

const DAY = 24 * 60 * 60 * 1000;

export function createBodyService({ config, db, now = Date.now, ring, store }) {
  const hosts = config.bodies.fixtureHosts;
  const own = !ring;
  ring ??= openKeyRing({ dir: config.bodies.keyDir, now });
  store ??= openBodyStore({ dir: config.bodies.storeDir, ring, now, globalBytes: config.bodies.globalMaxBytes });

  const scanExists = (scanId, userId) =>
    Boolean(
      db
        .prepare("SELECT 1 FROM scans s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.user_id = ? AND s.expires_at > ? AND u.deleted_at IS NULL")
        .get(scanId, userId, now()),
    );

  const service = {
    mode: "synthetic",
    ring,
    store,
    allowsTarget: (hostname) => isFixtureHost(hosts, hostname),
    // Can bodies be saved right now? (The key ring is the only moving part.)
    ready: () => ring.status().ok,
    unavailableReason: () => ring.status().reason,

    // Called after the scan itself has been saved. `scanned` is the validated capture's bodies and bodiesStatus.
    // Returns the summary the live response carries: counts and reasons, never any text.
    saveFromScan({ userId, scanId, bodies, bodiesStatus }) {
      const summary = (state, extra = {}) => ({ requested: true, state, saved: 0, bytes: 0, expiresAt: null, skipped: {}, ...extra });
      if (bodiesStatus?.state !== "captured") return summary("disabled", { reason: bodiesStatus?.reason ?? "scanner-off" });
      if (!ring.status().ok) return summary("unavailable", { reason: "key-unavailable" });
      const skipped = { ...(bodiesStatus.skipped ?? {}) };
      const bump = (r, n = 1) => (skipped[r] = (skipped[r] ?? 0) + n);
      const allowed = [];
      for (const b of bodies ?? []) {
        // The scanner is not trusted to have kept to its own list: the app checks every body's own address again.
        if (!isFixtureHost(hosts, hostOfUrl(b.url))) bump("host-not-allowed");
        else allowed.push({ ...b, url: redactUrl(b.url) });
      }
      if (!allowed.length) return summary("none", { skipped });
      if (!scanExists(scanId, userId)) {
        bump("scan-gone", allowed.length);
        return summary("none", { skipped });
      }
      let out;
      try {
        out = store.saveBodies({ userId, scanId, bodies: allowed });
      } catch (err) {
        if (err?.code === "key_unavailable") return summary("unavailable", { reason: "key-unavailable", skipped });
        console.error(JSON.stringify({ event: "bodies_save_failed", error: String(err?.message).slice(0, 120) }));
        return summary("unavailable", { reason: "store-error", skipped });
      }
      for (const [k, v] of Object.entries(out.skipped)) bump(k, v);
      const bytes = out.saved.reduce((n, b) => n + b.bytes, 0);
      return summary(out.saved.length ? "saved" : "none", { saved: out.saved.length, bytes, expiresAt: out.saved[0]?.expiresAt ?? null, skipped });
    },

    list: (userId, scanId) => store.list(userId, scanId),
    read: (userId, scanId, seq) => store.read(userId, scanId, seq),
    deleteBodies: (userId, scanId) => store.deleteBodies(userId, scanId),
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
