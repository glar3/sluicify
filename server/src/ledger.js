import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, truncateSync, writeSync } from "node:fs";
import { join } from "node:path";

// A small append-only ledger of DECISIONS (deleted account, deleted scan, revoked link), kept outside the
// database and outside every database backup, so that restoring an older backup cannot silently undo them.
// See docs/devel/plans/backup-reconciliation-design.md.
//
// It holds hashes, types and times and nothing else: no email, name, URL, scan content, provider subject or
// share-link secret (a share id IS the secret; only its SHA-256 is written). Each line carries the hash of the
// line before it, so an edit or a removed middle line is detected; a removed tail is detected by the database's
// applied position (see recovery.js).

// bodies_deleted: the owner deleted a scan's saved response text (the scan stays). It is about the body store, which is
// outside the database and its backups; the database has no state that could confirm it, so it is recorded directly
// (record() below), before the deletion is carried out. See bodies/decisions.js for how the body store obeys it.
export const TYPES = new Set(["genesis", "user_purged", "deletion_requested", "deletion_cancelled", "scan_deleted", "share_revoked", "bodies_deleted", "reconciliation_waived"]);
const KIND = { user_purged: "user", deletion_requested: "user", deletion_cancelled: "user", scan_deleted: "scan", share_revoked: "share", bodies_deleted: "scan" };
const ZERO = "0".repeat(64);

export const hashId = (kind, id) => createHash("sha256").update(`${kind}:${id}`).digest("hex");
const lineHash = (line) => createHash("sha256").update(line).digest("hex");

export class LedgerError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // "missing" | "unreadable" | "chain" | "format"
  }
}

// Parses and checks the whole file. A final line without its newline is an append that never finished: it is
// ignored here and cut off by the next append (the decision it was for is still in the outbox).
export function parseLedger(text) {
  const lines = text.split("\n");
  const partialTail = lines[lines.length - 1] !== "";
  lines.pop(); // either the unfinished last line or the empty string after the final newline
  if (!lines.length) throw new LedgerError("format", "ledger has no genesis line");
  const records = [];
  let headHash = null;
  for (const [i, line] of lines.entries()) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      throw new LedgerError("format", `line ${i + 1} is not JSON`);
    }
    if (!r || typeof r !== "object" || !TYPES.has(r.type) || !Number.isInteger(r.seq) || r.seq < 0 || typeof r.prev !== "string") {
      throw new LedgerError("format", `line ${i + 1} is not a ledger record`);
    }
    if (i === 0) {
      if (r.type !== "genesis" || typeof r.id !== "string") throw new LedgerError("format", "first line is not a genesis record");
    } else {
      const before = records[i - 1];
      if (r.type === "genesis") throw new LedgerError("chain", `a second genesis at line ${i + 1}`);
      if (r.seq !== before.seq + 1) throw new LedgerError("chain", `sequence gap at line ${i + 1}`);
      if (r.prev !== headHash) throw new LedgerError("chain", `hash chain broken at seq ${r.seq}`);
      if (KIND[r.type] && !/^[0-9a-f]{64}$/.test(r.h ?? "")) throw new LedgerError("format", `bad identifier hash at seq ${r.seq}`);
    }
    records.push(r);
    headHash = lineHash(line);
  }
  return { id: records[0].id, genesisSeq: records[0].seq, records, last: records[records.length - 1].seq, headHash, partialTail };
}

export function openLedger(dir, { now = Date.now } = {}) {
  const file = join(dir, "ledger.jsonl");
  const read = () => {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (err) {
      throw new LedgerError(err.code === "ENOENT" ? "missing" : "unreadable", `ledger cannot be read: ${err.code ?? err.message}`);
    }
    return parseLedger(text);
  };
  const writeLine = (obj, { exclusive = false } = {}) => {
    const line = `${JSON.stringify(obj)}\n`;
    const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (exclusive ? constants.O_EXCL : 0), 0o600);
    try {
      writeSync(fd, line);
      fsyncSync(fd); // the decision is on disk before anything counts it as recorded
    } finally {
      closeSync(fd);
    }
    return line;
  };
  return {
    dir,
    file,
    exists: () => existsSync(file),
    read,
    // A new ledger. Refuses to touch one that exists.
    initialize({ seq = 0, prev = ZERO } = {}) {
      mkdirSync(dir, { recursive: true });
      const genesis = { seq, t: now(), type: "genesis", id: randomBytes(16).toString("base64url"), prev };
      writeLine(genesis, { exclusive: true });
      return genesis;
    },
    // Adds one record and returns it. Re-reads and re-checks the whole ledger first: it is tiny, and a ledger
    // that does not verify must not grow.
    append(type, h, extra = {}) {
      if (!TYPES.has(type) || type === "genesis") throw new LedgerError("format", `cannot append a ${type} record`);
      const cur = read();
      if (cur.partialTail) {
        const text = readFileSync(file, "utf8");
        truncateSync(file, Buffer.byteLength(text.slice(0, text.lastIndexOf("\n") + 1)));
      }
      const rec = { seq: cur.last + 1, t: now(), type, ...(h ? { h } : {}), ...extra, prev: cur.headHash };
      writeLine(rec);
      return rec;
    },
    findNonce(nonce) {
      return read().records.find((r) => r.nonce === nonce) ?? null;
    },
    // Drops records older than `cutoff` (a prefix: the ledger is in time order) and keeps the chain verifiable
    // by starting the new file with a genesis that carries the last dropped sequence and its hash.
    prune(cutoff) {
      const cur = read();
      const keepFrom = cur.records.findIndex((r, i) => i > 0 && r.t >= cutoff);
      if (keepFrom <= 1) return 0; // nothing older than the genesis to drop
      const dropped = cur.records.slice(1, keepFrom);
      const lastDropped = cur.records[keepFrom - 1];
      const prevLine = JSON.stringify(lastDropped);
      const genesis = { seq: lastDropped.seq, t: now(), type: "genesis", id: cur.id, prev: lineHash(prevLine) };
      const kept = cur.records.slice(keepFrom);
      let text = `${JSON.stringify(genesis)}\n`;
      let head = lineHash(JSON.stringify(genesis));
      for (const r of kept) {
        const line = JSON.stringify({ ...r, prev: head });
        text += `${line}\n`;
        head = lineHash(line);
      }
      const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
      const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      try {
        writeSync(fd, text);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, file);
      return dropped.length;
    },
    // Sets a damaged ledger aside (never deleted) so a new one can start; used only by the break-glass path.
    quarantine() {
      const aside = `${file}.broken-${now()}`;
      renameSync(file, aside);
      return aside;
    },
  };
}

// ---- Database side ------------------------------------------------------------------------------

export const getMeta = (db, key) => db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value ?? null;
export const setMeta = (db, key, value) => db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));

const ledgers = new WeakMap();
export const attachLedger = (db, ledger) => ledgers.set(db, ledger);
export const ledgerOf = (db) => ledgers.get(db) ?? null;

// A decision is about to be (or is being) made. Written to the outbox first, in the same transaction when
// there is one. settle() records it in the ledger once the database confirms it really happened, so a crash
// can neither lose a decision nor record one that did not happen. No ledger attached: does nothing.
export function intend(db, type, id, extra = {}) {
  if (!ledgers.has(db)) return;
  db.prepare("INSERT INTO ledger_outbox (nonce, type, id, extra) VALUES (?, ?, ?, ?)").run(randomBytes(12).toString("base64url"), type, id, JSON.stringify(extra));
}

// Writes one decision straight into the ledger (no outbox) and moves the database's applied position if it is
// contiguous. For decisions the database cannot confirm itself because what they are about lives elsewhere
// (bodies_deleted). The caller records BEFORE it acts: a crash in between leaves a recorded decision not yet carried
// out, which the next start-up carries out, and never an act the ledger does not know about. No ledger attached: null.
export function record(db, type, id, extra = {}) {
  const ledger = ledgers.get(db);
  if (!ledger) return null;
  const rec = ledger.append(type, hashId(KIND[type], id), extra);
  const applied = Number(getMeta(db, "ledger_applied_seq") ?? -1);
  if (applied === rec.seq - 1) setMeta(db, "ledger_applied_seq", rec.seq);
  return rec;
}

// Has the decision named by this outbox row happened, as far as the database can tell?
function confirmed(db, { type, id }) {
  const one = (sql) => db.prepare(sql).get(id);
  switch (type) {
    case "user_purged":
      return !one("SELECT 1 FROM users WHERE id = ?");
    case "deletion_requested":
      return Boolean(one("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NOT NULL"));
    case "deletion_cancelled":
      return Boolean(one("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL"));
    case "scan_deleted":
      return !one("SELECT 1 FROM scans WHERE id = ?");
    case "share_revoked":
      return !one("SELECT 1 FROM shares WHERE id = ? AND revoked_at IS NULL");
    default:
      return false;
  }
}

// Moves every confirmed outbox row into the ledger and advances the database's applied position, one record
// at a time and only while the position is contiguous. If the database is behind a longer ledger (it was
// restored from an older backup) the position does NOT move, so the lock stays on until a reconcile.
// Never throws: a ledger that cannot be written leaves the rows queued and reports it.
export function settle(db, log = (line) => console.error(JSON.stringify(line))) {
  const ledger = ledgers.get(db);
  if (!ledger) return { settled: 0, pending: 0 };
  let settled = 0;
  const rows = db.prepare("SELECT nonce, type, id, extra FROM ledger_outbox ORDER BY rowid").all();
  for (const row of rows) {
    try {
      if (confirmed(db, row)) {
        const rec = ledger.findNonce(row.nonce) ?? ledger.append(row.type, hashId(KIND[row.type], row.id), { ...JSON.parse(row.extra), nonce: row.nonce });
        const applied = Number(getMeta(db, "ledger_applied_seq") ?? -1);
        if (applied === rec.seq - 1) setMeta(db, "ledger_applied_seq", rec.seq);
        settled++;
      }
      db.prepare("DELETE FROM ledger_outbox WHERE nonce = ?").run(row.nonce);
    } catch (err) {
      log({ event: "ledger_write_failed", error: String(err.message).slice(0, 200) });
      break;
    }
  }
  return { settled, pending: db.prepare("SELECT count(*) n FROM ledger_outbox").get().n };
}

// First start: a database with no ledger identity and no ledger gets one. A database with no identity beside a
// ledger that already holds decisions is NOT adopted (it predates them: recovery.js locks it for reconcile).
export function bootstrapLedger(db, ledger) {
  const dbId = getMeta(db, "ledger_id");
  if (!ledger.exists()) {
    if (dbId) return; // the database has used a ledger before and it is gone: the lock reports it
    const g = ledger.initialize();
    setMeta(db, "ledger_id", g.id);
    setMeta(db, "ledger_applied_seq", g.seq);
    return;
  }
  let led;
  try {
    led = ledger.read();
  } catch {
    return; // the lock reports it
  }
  if (!dbId && led.last === led.genesisSeq) {
    setMeta(db, "ledger_id", led.id);
    setMeta(db, "ledger_applied_seq", led.last);
  }
}
