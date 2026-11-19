import { statSync } from "node:fs";
import { finalStates } from "../db/reconcile.js";
import { hashId } from "../ledger.js";

// How the body store obeys the decision ledger.
//
// The body store is outside the database and its backups, so restoring the DATABASE can never bring a body back. What
// the ledger closes is the remaining gap: the body store's own files being put back from an older copy (a volume
// snapshot, a copied directory). Such a copy can contain a body that was deleted afterwards. The ledger remembers every
// deletion decision by hash, so the store checks each body against it:
//
//   - the scan was deleted            (scan_deleted)
//   - the owner deleted its responses (bodies_deleted)
//   - the account was purged, or its deletion is pending and not cancelled (user_purged, deletion_requested)
//
// The check runs on every read and list (so a restored file is inert even before any sweep) and in every sweep (which
// then deletes the rows). A ledger that cannot be read blocks everything: bodies are ephemeral, so the fail-closed answer
// is to show none and let the recovery lock and the sweep purge them.

export function decisionsFrom(records) {
  const { users, scans } = finalStates(records);
  const scanHashes = new Set(scans);
  for (const r of records) if (r.type === "bodies_deleted") scanHashes.add(r.h);
  const userHashes = new Set();
  for (const [h, s] of users) if (s.state === "purged" || s.state === "requested") userHashes.add(h);
  return { scans: scanHashes, users: userHashes };
}

// A reader that re-parses the ledger only when the file changed (it is tiny, but reads are frequent).
export function createDecisionView(ledger) {
  let key = null;
  let cached = null;
  const refresh = () => {
    let st;
    try {
      st = statSync(ledger.file);
    } catch (err) {
      key = null;
      cached = null;
      throw err;
    }
    const k = `${st.size}:${st.mtimeMs}`;
    if (k !== key) {
      cached = decisionsFrom(ledger.read().records);
      key = k;
    }
    return cached;
  };
  return {
    current: refresh,
    // true when this body must not be shown: the ledger says it was deleted, or the ledger cannot be trusted
    blocked(scanId, userId) {
      try {
        const d = refresh();
        return d.scans.has(hashId("scan", scanId)) || d.users.has(hashId("user", userId));
      } catch {
        key = null;
        return true;
      }
    },
  };
}
