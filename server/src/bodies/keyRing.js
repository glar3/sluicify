import { closeSync, constants, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

// The key ring for the response-text store (V1a, local TEST key custody; not a production key-custody decision).
//
//   - One independent RANDOM 256-bit key per UTC day. Not derived from anything that persists, so destroying a day's
//     key really does destroy the only copy this program ever made of it.
//   - The ring file holds only today's and yesterday's keys. A body lives at most 24 hours, so it spans at most two UTC
//     days; a key older than that is removed from the file and zeroed in memory.
//   - It lives in its OWN directory, outside the data, backup, ledger and body-store directories, and is mounted only in
//     the app (never the scanner or the gateway). Directory 0700, file 0600 (not verifiable on Windows).
//   - Written the way provisionTicketKeys writes the ticket key: a random temporary name created exclusively, not
//     following links, then renamed over the ring. If the new ring cannot be written the new key is discarded: nothing
//     is ever encrypted under a key that is not on disk.
//
// What this does NOT do: erase anything by itself. A copy of the ring in a snapshot or backup of the key directory keeps
// those keys; the process (and the crypto library) may hold copies in memory until they are collected; a compromised
// app process holds the keys. Losing the ring makes the bodies encrypted under it unrecoverable. Deleting keys is
// defence in depth behind expiry and physical deletion, never the promise.

const DAY = 24 * 60 * 60 * 1000;
const DAY_NAME = /^\d{4}-\d{2}-\d{2}$/;
export const dayOf = (t) => new Date(t).toISOString().slice(0, 10);

export function openKeyRing({ dir, now = Date.now }) {
  const file = join(dir, "ring.json");
  const keys = new Map(); // day -> Buffer(32)
  let status = { ok: false, reason: "not-loaded" };

  const zero = () => {
    for (const k of keys.values()) k.fill(0);
    keys.clear();
  };

  function write() {
    const body = JSON.stringify({ v: 1, keys: Object.fromEntries([...keys].map(([d, k]) => [d, k.toString("base64")])) });
    const tmp = `${file}.${randomBytes(8).toString("hex")}.tmp`;
    const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
    try {
      writeSync(fd, body);
      fsyncSync(fd);
    } catch (err) {
      closeSync(fd);
      rmSync(tmp, { force: true });
      throw err;
    }
    closeSync(fd);
    renameSync(tmp, file);
  }

  function load() {
    zero();
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (lstatSync(dir).isSymbolicLink()) return (status = { ok: false, reason: "ring-dir-is-a-link" });
      let text;
      try {
        const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        try {
          text = readFileSync(fd, "utf8");
        } finally {
          closeSync(fd);
        }
      } catch (err) {
        if (err.code !== "ENOENT") return (status = { ok: false, reason: "ring-unreadable" });
        return (status = { ok: true, reason: null }); // no ring yet: the first rotate() makes one
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return (status = { ok: false, reason: "ring-corrupt" });
      }
      if (parsed?.v !== 1 || typeof parsed.keys !== "object" || parsed.keys === null) return (status = { ok: false, reason: "ring-corrupt" });
      for (const [day, b64] of Object.entries(parsed.keys)) {
        const key = typeof b64 === "string" ? Buffer.from(b64, "base64") : null;
        if (!DAY_NAME.test(day) || !key || key.length !== 32) {
          zero();
          return (status = { ok: false, reason: "ring-corrupt" }); // never overwritten: an operator decides
        }
        keys.set(day, key);
      }
      return (status = { ok: true, reason: null });
    } catch {
      zero();
      return (status = { ok: false, reason: "ring-unavailable" });
    }
  }

  // Make sure today has a key, and that nothing older than yesterday (or from the future: the clock moved back) is kept.
  // Safe to call as often as you like. Returns the status.
  function rotate(t = now()) {
    if (!status.ok) return status;
    const today = dayOf(t);
    const keep = new Set([today, dayOf(t - DAY)]);
    let changed = false;
    for (const [day, key] of [...keys]) {
      if (!keep.has(day)) {
        key.fill(0);
        keys.delete(day);
        changed = true;
      }
    }
    if (!keys.has(today)) {
      keys.set(today, randomBytes(32));
      changed = true;
    }
    if (changed) {
      try {
        write();
      } catch {
        // Not on disk, so not used: every key is dropped from memory and the ring is unusable until it is reloaded.
        zero();
        status = { ok: false, reason: "ring-write-failed" };
      }
    }
    return status;
  }

  load();
  return {
    // The key to encrypt with now: { day, key } or null when the ring is unusable.
    current(t = now()) {
      if (!rotate(t).ok) return null;
      const day = dayOf(t);
      return { day, key: keys.get(day) };
    },
    // The key a body written on `day` was encrypted under, or null (older than yesterday, never existed, ring lost).
    keyFor(day) {
      return status.ok ? (keys.get(day) ?? null) : null;
    },
    days: () => (status.ok ? [...keys.keys()].sort() : []),
    rotate,
    reload: load,
    status: () => ({ ...status }),
    // Zero every key held in memory (shutdown, and tests).
    close() {
      zero();
      status = { ok: false, reason: "closed" };
    },
    // Test seam only: the live key buffers, to prove they are zeroed when they leave the ring.
    _held: () => new Map(keys),
  };
}
