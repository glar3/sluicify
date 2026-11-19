import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dayOf, openKeyRing } from "../src/bodies/keyRing.js";

// TEST key custody only: random test keys in a temporary directory. See bodies/keyRing.js for what it does not do.

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 15, 12);
const tmp = () => mkdtempSync(join(tmpdir(), "sluicify-ring-"));
const ringFile = (dir) => join(dir, "ring.json");
const readRing = (dir) => JSON.parse(readFileSync(ringFile(dir), "utf8"));
const isWin = process.platform === "win32";

test("a new ring gets one random 32-byte key for today, written to its own directory", () => {
  const dir = tmp();
  const ring = openKeyRing({ dir, now: () => T0 });
  assert.deepEqual(ring.status(), { ok: true, reason: null });
  const cur = ring.current(T0);
  assert.equal(cur.day, "2026-11-15");
  assert.equal(cur.key.length, 32);
  assert.deepEqual(Object.keys(readRing(dir).keys), ["2026-11-15"]);
  assert.equal(Buffer.from(readRing(dir).keys["2026-11-15"], "base64").compare(cur.key), 0);
  const other = openKeyRing({ dir: tmp(), now: () => T0 });
  assert.notEqual(other.current(T0).key.compare(cur.key), 0, "every ring's keys are independent random values");
  if (!isWin) {
    assert.equal(statSync(ringFile(dir)).mode & 0o777, 0o600, "file is owner-only");
    assert.equal(statSync(dir).mode & 0o777, 0o700, "directory is owner-only");
  }
});

test("rotation: today and yesterday are kept, older keys leave the file and are zeroed in memory", () => {
  const dir = tmp();
  const ring = openKeyRing({ dir, now: () => T0 });
  const k0 = ring.current(T0).key;
  const d0 = dayOf(T0);
  const k0copy = Buffer.from(k0);
  const held0 = ring._held().get(d0);
  assert.ok(held0.some((b) => b !== 0));

  const k1 = ring.current(T0 + DAY).key;
  assert.deepEqual(ring.days(), [dayOf(T0), dayOf(T0 + DAY)], "yesterday's key is still there (a body written yesterday is still readable)");
  assert.equal(ring.keyFor(d0).compare(k0copy), 0);

  ring.current(T0 + 2 * DAY);
  assert.deepEqual(ring.days(), [dayOf(T0 + DAY), dayOf(T0 + 2 * DAY)]);
  assert.equal(ring.keyFor(d0), null, "the key of the day before yesterday is gone");
  assert.ok(held0.every((b) => b === 0), "and its buffer in memory was zeroed, not just dropped");
  assert.ok(k1.some((b) => b !== 0), "today's and yesterday's buffers were left alone");
  const file = readFileSync(ringFile(dir), "utf8");
  assert.ok(!file.includes(k0copy.toString("base64")), "the removed key is no longer in the file");
  assert.deepEqual(Object.keys(readRing(dir).keys), [dayOf(T0 + DAY), dayOf(T0 + 2 * DAY)]);
});

test("a ring survives a restart (same keys), and keeps only what is still within its window", () => {
  const dir = tmp();
  const a = openKeyRing({ dir, now: () => T0 });
  const key = Buffer.from(a.current(T0).key);
  a.close();
  assert.deepEqual(a.status(), { ok: false, reason: "closed" }, "closed rings hold and give out nothing");
  assert.equal(a.current(T0), null);
  const b = openKeyRing({ dir, now: () => T0 + 1000 });
  assert.equal(b.keyFor("2026-11-15").compare(key), 0);
  assert.equal(b.current(T0 + 1000).key.compare(key), 0, "no new key while today's exists");
});

test("a clock that moved back drops keys from the future instead of trusting them", () => {
  const dir = tmp();
  const ring = openKeyRing({ dir, now: () => T0 + 5 * DAY });
  const future = ring._held();
  ring.current(T0 + 5 * DAY);
  const futureKey = ring._held().get(dayOf(T0 + 5 * DAY));
  ring.current(T0); // the clock is now days earlier
  assert.deepEqual(ring.days(), [dayOf(T0)]);
  assert.ok(futureKey.every((b) => b === 0));
  assert.ok(future);
});

test("missing or damaged key material fails closed: no key, nothing overwritten", () => {
  const dir = tmp();
  writeFileSync(ringFile(dir), "{ not json");
  const ring = openKeyRing({ dir, now: () => T0 });
  assert.equal(ring.status().ok, false);
  assert.equal(ring.status().reason, "ring-corrupt");
  assert.equal(ring.current(T0), null, "no key to encrypt with");
  assert.equal(ring.keyFor("2026-11-15"), null);
  assert.equal(readFileSync(ringFile(dir), "utf8"), "{ not json", "a damaged ring is left for an operator, never silently replaced");
  for (const bad of [JSON.stringify({ v: 2, keys: {} }), JSON.stringify({ v: 1, keys: { "2026-11-15": "c2hvcnQ=" } }), JSON.stringify({ v: 1, keys: { today: Buffer.alloc(32).toString("base64") } })]) {
    writeFileSync(ringFile(dir), bad);
    assert.equal(ring.reload().ok, false, bad);
  }
  rmSync(ringFile(dir));
  assert.equal(ring.reload().ok, true, "a ring that is simply absent is created fresh (new bodies only)");
  assert.ok(ring.current(T0));
});

test("a ring that cannot be written is unusable and holds no key in memory", () => {
  const dir = tmp();
  const ring = openKeyRing({ dir, now: () => T0 });
  const key = ring.current(T0).key;
  const held = ring._held().get("2026-11-15");
  rmSync(dir, { recursive: true });
  writeFileSync(dir, "now a file, not a directory"); // the directory is gone: the next write fails
  assert.equal(ring.current(T0 + DAY), null, "no key is handed out that is not on disk");
  assert.equal(ring.status().reason, "ring-write-failed");
  assert.ok(held.every((b) => b === 0) && key.every((b) => b === 0), "everything held was zeroed");
  assert.deepEqual(ring.days(), []);
});

test("a ring directory that is a symlink is refused", { skip: isWin && "symlinks need privileges on Windows" }, () => {
  const real = tmp();
  const dir = join(tmpdir(), `sluicify-ring-link-${process.pid}`);
  rmSync(dir, { force: true });
  symlinkSync(real, dir);
  const ring = openKeyRing({ dir, now: () => T0 });
  assert.equal(ring.status().ok, false);
  assert.ok(!existsSync(ringFile(real)));
  rmSync(dir, { force: true });
});

test("a ring file that is a symlink is not followed", { skip: isWin && "symlinks need privileges on Windows" }, () => {
  const dir = tmp();
  const elsewhere = join(tmp(), "target.json");
  writeFileSync(elsewhere, JSON.stringify({ v: 1, keys: {} }));
  symlinkSync(elsewhere, ringFile(dir));
  assert.equal(openKeyRing({ dir, now: () => T0 }).status().ok, false);
});

test("no key material is ever written to a log line, and the ring file is the only place it goes", async () => {
  const { mock } = await import("node:test");
  const lines = [];
  const spies = ["log", "error", "warn", "info", "debug"].map((m) => mock.method(console, m, (...a) => lines.push(a.map(String).join(" "))));
  const dir = tmp();
  const ring = openKeyRing({ dir, now: () => T0 });
  const k0 = ring.current(T0).key.toString("base64");
  const k1 = ring.current(T0 + DAY).key.toString("base64");
  ring.reload();
  writeFileSync(ringFile(dir), "{ damaged");
  ring.reload();
  ring.close();
  spies.forEach((s) => s.mock.restore());
  const text = lines.join("\n");
  assert.ok(!text.includes(k0) && !text.includes(k1), "no log line carried a key");
  assert.ok(!JSON.stringify(ring.status()).includes(k0), "and neither does the status");
});
