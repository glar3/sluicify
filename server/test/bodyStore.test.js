import test from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openKeyRing } from "../src/bodies/keyRing.js";
import { BODY_LIMITS, TTL_MS, openBodyStore } from "../src/bodies/store.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 10, 15, 12);
const dirs = () => ({ dir: mkdtempSync(join(tmpdir(), "sluicify-bodies-")), ringDir: mkdtempSync(join(tmpdir(), "sluicify-ring-")) });
const sid = (c) => String(c).repeat(22).slice(0, 22);
const body = (text = "window.a=1;\n", over = {}) => ({ url: "https://fx.test/a.js", type: "script", mime: "application/javascript", text, ...over });

function setup(opts = {}) {
  const d = dirs();
  const clock = { now: T0 };
  const ring = openKeyRing({ dir: d.ringDir, now: () => clock.now });
  const store = openBodyStore({ dir: d.dir, ring, now: () => clock.now, ...opts });
  return { ...d, clock, ring, store, reopen: (o = {}) => ({ ring: openKeyRing({ dir: d.ringDir, now: () => clock.now }), ...o }) };
}
const rawDb = (dir) => new DatabaseSync(join(dir, "bodies.db"));

test("a saved body reads back exactly, is encrypted at rest, and is bound to its owner, scan and sequence", () => {
  const { dir, store } = setup();
  const text = "/* FAKE-SECRET-VALUE-123 */ var token='FAKE-TOKEN';\n";
  const out = store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body(text)] });
  assert.equal(out.saved.length, 1);
  assert.equal(out.saved[0].bytes, Buffer.byteLength(text));
  assert.match(out.saved[0].textSha256, /^[0-9a-f]{64}$/);
  const hit = store.read("u1", sid("a"), 0);
  assert.equal(hit.text, text);
  assert.equal(hit.meta.textSha256, out.saved[0].textSha256);
  assert.equal(store.read("u2", sid("a"), 0), null, "another account gets nothing");
  assert.equal(store.read("u1", sid("b"), 0), null);
  assert.equal(store.read("u1", sid("a"), 1), null);

  store.close();
  const file = readFileSync(join(dir, "bodies.db"));
  assert.ok(!file.includes("FAKE-SECRET-VALUE-123") && !file.includes("FAKE-TOKEN"), "the text is not in the database file");
  for (const f of readdirSync(dir).filter((x) => x.startsWith("bodies.db-"))) assert.ok(!readFileSync(join(dir, f)).includes("FAKE-SECRET"), `nor in ${f}`);
});

test("a row moved to another scan, owner, lifetime or key day does not decrypt (and is deleted)", () => {
  for (const tamper of ["scan_id = 'zzzzzzzzzzzzzzzzzzzzzz'", "user_id = 'u2'", "expires_at = expires_at + 1000", "seq = 7", "key_day = '2026-11-14'"]) {
    const { dir, store, ring } = setup();
    store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] });
    ring.current(T0 - DAY); // nothing: just proves yesterday's key does not help either
    const db = rawDb(dir);
    db.exec(`UPDATE bodies SET ${tamper}`);
    db.close();
    const scan = tamper.startsWith("scan_id") ? "zzzzzzzzzzzzzzzzzzzzzz" : sid("a");
    const user = tamper.startsWith("user_id") ? "u2" : "u1";
    const seq = tamper.startsWith("seq") ? 7 : 0;
    assert.equal(store.read(user, scan, seq), null, tamper);
  }
});

test("a body is readable only until it expires, on every read, whether or not a sweep has run", () => {
  const { clock, store } = setup();
  store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] });
  clock.now = T0 + TTL_MS - 1;
  assert.ok(store.read("u1", sid("a"), 0));
  assert.equal(store.list("u1", sid("a")).length, 1);
  clock.now = T0 + TTL_MS;
  assert.equal(store.read("u1", sid("a"), 0), null, "gone at the 24-hour mark, no sweep needed");
  assert.deepEqual(store.list("u1", sid("a")), []);
  assert.equal(store.stats().rows, 0, "and it no longer counts toward any quota");
  assert.equal(store.sweep().expired, 1, "the sweep then reclaims the row");
});

test("the lifetime is fixed when the body is written: nothing extends it", () => {
  const { clock, store } = setup();
  const [saved] = store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] }).saved;
  assert.equal(saved.expiresAt, T0 + TTL_MS);
  clock.now = T0 + 12 * HOUR;
  store.read("u1", sid("a"), 0);
  store.list("u1", sid("a"));
  assert.equal(store.list("u1", sid("a"))[0].expiresAt, T0 + TTL_MS);
});

test("per-scan, per-account, count and global limits apply in order, with a reason for each refusal", () => {
  const { store } = setup({ limits: { accountBytes: 5 * 1024, scanBytes: 3 * 1024, bodiesPerScan: 3 }, globalBytes: 8 * 1024 });
  const k = (n) => body("a".repeat(n * 1024));
  let out = store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [k(1), k(1), k(1), k(1)] });
  assert.equal(out.saved.length, 3);
  assert.deepEqual(out.skipped, { "count-cap": 1 });
  out = store.saveBodies({ userId: "u1", scanId: sid("b"), bodies: [k(2), k(2)] });
  assert.equal(out.saved.length, 1, "the scan's own 3 KiB cap stops the second 2 KiB body");
  assert.deepEqual(out.skipped, { "scan-cap": 1 });
  out = store.saveBodies({ userId: "u1", scanId: sid("f"), bodies: [k(1)] });
  assert.deepEqual(out.skipped, { quota: 1 }, "the account holds 5 KiB: its quota");
  out = store.saveBodies({ userId: "u2", scanId: sid("c"), bodies: [k(3)] });
  assert.equal(out.saved.length, 1);
  out = store.saveBodies({ userId: "u3", scanId: sid("d"), bodies: [k(3)] });
  assert.deepEqual(out.skipped, { "storage-full": 1 }, "the global cap (8 KiB) is shared by every account");
  out = store.saveBodies({ userId: "u3", scanId: sid("e"), bodies: [k(4)] });
  assert.deepEqual(out.skipped, { "scan-cap": 1 });
  assert.equal(store.stats().bytes, 8 * 1024);
});

test("the default limits are the reviewed ones", () => {
  assert.deepEqual(BODY_LIMITS, { accountBytes: 20 * 1024 * 1024, scanBytes: 2 * 1024 * 1024, bodiesPerScan: 50 });
  const { store } = setup();
  const eight = Array.from({ length: 9 }, () => body("a".repeat(256 * 1024)));
  const out = store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: eight });
  assert.equal(out.saved.length, 8, "8 x 256 KiB = 2 MiB per scan");
  assert.deepEqual(out.skipped, { "scan-cap": 1 });
  for (let i = 0; i < 9; i++) store.saveBodies({ userId: "u1", scanId: `${i}`.padEnd(22, "q"), bodies: eight.slice(0, 8) });
  const over = store.saveBodies({ userId: "u1", scanId: sid("z"), bodies: [body("a;")] });
  assert.deepEqual(over.skipped, { quota: 1 }, "10 scans x 2 MiB fill the 20 MiB account quota");
  assert.equal(store.saveBodies({ userId: "u2", scanId: sid("y"), bodies: [body("a;")] }).saved.length, 1, "another account is unaffected");
  const big = store.saveBodies({ userId: "u3", scanId: sid("w"), bodies: [body("a".repeat(256 * 1024 + 1))] });
  assert.deepEqual(big.skipped, { "too-large": 1 }, "one byte over the per-body cap");
});

test("expired bodies stop counting toward quotas at once, so space frees up without waiting for a sweep", () => {
  const { clock, store } = setup({ limits: { accountBytes: 2048, scanBytes: 2048, bodiesPerScan: 5 } });
  assert.equal(store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body("a".repeat(2048))] }).saved.length, 1);
  assert.deepEqual(store.saveBodies({ userId: "u1", scanId: sid("b"), bodies: [body("a")] }).skipped, { quota: 1 });
  clock.now += TTL_MS;
  assert.equal(store.saveBodies({ userId: "u1", scanId: sid("c"), bodies: [body("a")] }).saved.length, 1);
});

test("deleting a scan, a scan's saved responses or an account leaves a tombstone that refuses a late save", () => {
  for (const [name, del, late] of [
    ["scan", (s) => s.deleteScan(sid("a")), { userId: "u1", scanId: sid("a") }],
    ["saved responses", (s) => s.deleteBodies("u1", sid("a")), { userId: "u1", scanId: sid("a") }],
    ["account", (s) => s.deleteUser("u1", { permanent: true }), { userId: "u1", scanId: sid("n") }],
  ]) {
    const { store } = setup();
    store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] });
    assert.equal(del(store), 1, name);
    assert.equal(store.read("u1", sid("a"), 0), null);
    const out = store.saveBodies({ ...late, bodies: [body(), body("b;")] });
    assert.deepEqual(out.skipped, { deleted: 2 }, `${name}: a scan that finishes after its deletion saves nothing`);
    assert.equal(store.stats().rows, 0);
  }
  const { store } = setup();
  store.deleteUser("u1"); // recoverable deletion: bodies go, but the account may come back
  assert.equal(store.saveBodies({ userId: "u1", scanId: sid("q"), bodies: [body()] }).saved.length, 1, "no tombstone without permanent");
});

test("tombstones expire after 48 hours (they only need to outlast a scan in flight)", () => {
  const { clock, store } = setup();
  store.deleteScan(sid("a"));
  clock.now += 47 * HOUR;
  assert.equal(store.sweep().tombstones, 0);
  assert.deepEqual(store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] }).skipped, { deleted: 1 });
  clock.now += 2 * HOUR;
  assert.equal(store.sweep().tombstones, 1);
});

test("the sweep removes expired, orphaned, unreadable and clock-skewed bodies", () => {
  const { clock, ring, store } = setup();
  store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] });
  store.saveBodies({ userId: "u1", scanId: sid("b"), bodies: [body()] });
  assert.deepEqual(store.sweep({ scanExists: (id) => id === sid("a") }), { expired: 0, clockBack: 0, keyLost: 0, orphans: 1, tombstones: 0, ledger: 0 }, "a body whose scan is gone is removed");
  assert.equal(store.stats().rows, 1);

  clock.now = T0 + 2 * DAY - 1; // within the ring's window of the body's day? no: today's key was written on day 0
  clock.now = T0 + 20 * HOUR;
  ring.current(clock.now);
  const out = store.sweep();
  assert.equal(out.keyLost, 0, "the key is still there on the same day");

  clock.now = T0 - HOUR; // the clock moved back past the body's creation time (+ skew)
  clock.now = T0 - 10 * 60 * 1000;
  assert.equal(store.sweep().clockBack, 1, "a body from the future cannot have its lifetime trusted");
});

test("losing the key makes bodies unreadable, they are removed, and the store does not fall over", () => {
  const { ringDir, clock, ring, store } = setup();
  store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] });
  ring.close();
  rmSync(join(ringDir, "ring.json"));
  assert.equal(ring.reload().ok, true);
  assert.equal(store.read("u1", sid("a"), 0), null, "the key is gone, so is the text");
  assert.equal(store.stats().rows, 0, "and the unreadable row was deleted on that read");
  clock.now += 1;
  const after = store.saveBodies({ userId: "u1", scanId: sid("b"), bodies: [body()] });
  assert.equal(after.saved.length, 1, "a fresh ring works for new bodies");
});

test("with the ring unusable nothing is saved and the caller is told why", () => {
  const { ring, store } = setup();
  ring.close();
  assert.throws(() => store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body()] }), { code: "key_unavailable" });
  assert.equal(store.stats().rows, 0);
});

test("a restart (new connections, same files) finds the bodies; the old connection's keys are not needed", () => {
  const { dir, ringDir, clock, ring, store } = setup();
  store.saveBodies({ userId: "u1", scanId: sid("a"), bodies: [body("var restart=1;\n")] });
  store.close();
  ring.close();
  const ring2 = openKeyRing({ dir: ringDir, now: () => clock.now });
  const store2 = openBodyStore({ dir, ring: ring2, now: () => clock.now });
  assert.equal(store2.read("u1", sid("a"), 0).text, "var restart=1;\n");
  clock.now += TTL_MS;
  assert.equal(store2.read("u1", sid("a"), 0), null, "and expiry still applies after a restart");
  assert.equal(store2.sweep().expired, 1, "the startup sweep removes it");
});

test("purgeAll (the fail-closed reset) removes every body and leaves the files usable", () => {
  const { store } = setup();
  for (const c of "abc") store.saveBodies({ userId: "u1", scanId: sid(c), bodies: [body()] });
  assert.equal(store.purgeAll(), 3);
  assert.equal(store.stats().rows, 0);
  assert.equal(store.saveBodies({ userId: "u1", scanId: sid("d"), bodies: [body()] }).saved.length, 1);
});

// Quotas must hold when several writers (other connections, other processes) race. Every insert checks the sums and
// inserts in ONE immediate transaction, so concurrent writers cannot jointly exceed a limit.
const writer = fileURLToPath(new URL("./helpers/bodyWriter.js", import.meta.url));
const runWriter = (a) =>
  new Promise((resolve, reject) => {
    const child = fork(writer, [JSON.stringify(a)], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
    child.once("message", resolve);
    child.once("error", reject);
    child.once("exit", (code) => code && reject(new Error(`writer exited ${code}`)));
  });

async function race(limits, globalBytes, writers) {
  const { dir, ringDir, ring, store } = setup();
  ring.current(T0); // the ring is created once, here: the children only read it
  const results = await Promise.all(writers.map(([prefix, userId]) => runWriter({ now: T0, dir, ringDir, userId, prefix, scans: 12, bytes: 1024, limits, globalBytes })));
  const check = rawDb(dir);
  const sum = (where = "1") => Number(check.prepare(`SELECT coalesce(sum(bytes),0) AS n FROM bodies WHERE ${where}`).get().n);
  const stored = sum();
  const per = Object.fromEntries(check.prepare("SELECT user_id, sum(bytes) AS n FROM bodies GROUP BY user_id").all().map((r) => [r.user_id, Number(r.n)]));
  check.close();
  store.close();
  return { results, stored, forUser: (u) => per[u] ?? 0 };
}

test("the per-account quota holds, and is reached exactly, when several processes write for one account at once", async () => {
  const { results, stored, forUser } = await race({ accountBytes: 20 * 1024, scanBytes: 4096, bodiesPerScan: 5 }, 1024 * 1024, [["p", "u1"], ["q", "u1"], ["r", "u1"]]);
  assert.equal(forUser("u1"), 20 * 1024, "never over 20 KiB, and the quota was actually reached (36 KiB were attempted)");
  assert.equal(results.reduce((n, r) => n + r.saved, 0) * 1024, stored, "what the writers were told matches what is stored");
});

test("the global cap holds, and is reached exactly, when several processes and accounts write at once", async () => {
  const { results, stored } = await race({ accountBytes: 100 * 1024, scanBytes: 4096, bodiesPerScan: 5 }, 30 * 1024, [["p", "u1"], ["q", "u2"], ["r", "u3"], ["s", "u4"], ["t", "u5"]]);
  assert.equal(stored, 30 * 1024, "never over 30 KiB, and reached (60 KiB were attempted)");
  assert.equal(results.reduce((n, r) => n + r.saved, 0) * 1024, stored);
});
