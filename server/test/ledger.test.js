import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LedgerError, hashId, openLedger, parseLedger } from "../src/ledger.js";

const fresh = (clock = { t: 1_000 }) => {
  const dir = mkdtempSync(join(tmpdir(), "sluicify-ledger-unit-"));
  return { dir, clock, ledger: openLedger(dir, { now: () => clock.t }) };
};
const H = (c) => c.repeat(64);

test("a new ledger has one genesis line, refuses to be created twice, and is private to its owner", () => {
  const { ledger, dir } = fresh();
  const g = ledger.initialize();
  assert.equal(g.type, "genesis");
  assert.equal(ledger.read().last, 0);
  assert.throws(() => ledger.initialize(), /EEXIST/);
  assert.equal(readFileSync(join(dir, "ledger.jsonl"), "utf8").trim().split("\n").length, 1);
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "ledger.jsonl")).mode & 0o077, 0);
});

test("records chain to each other with consecutive sequence numbers, and the whole file verifies", () => {
  const { ledger, clock } = fresh();
  ledger.initialize();
  for (const [i, type] of ["user_purged", "scan_deleted", "share_revoked"].entries()) {
    clock.t += 10;
    const r = ledger.append(type, H("abc"[i]), { nonce: `n${i}` });
    assert.equal(r.seq, i + 1);
  }
  const led = ledger.read();
  assert.equal(led.last, 3);
  assert.equal(led.records.length, 4);
  assert.equal(ledger.findNonce("n1").type, "scan_deleted");
  assert.equal(ledger.findNonce("nope"), null);
});

test("any edit, removed middle line, reordering, garbage or second genesis is detected", () => {
  const { ledger, dir } = fresh();
  ledger.initialize();
  for (const h of ["a", "b", "c", "d"]) ledger.append("scan_deleted", H(h));
  const file = join(dir, "ledger.jsonl");
  const lines = readFileSync(file, "utf8").trim().split("\n");
  const code = (ls) => {
    try {
      parseLedger(`${ls.join("\n")}\n`);
      return "accepted";
    } catch (e) {
      return e instanceof LedgerError ? e.code : "other";
    }
  };
  assert.equal(code(lines), "accepted");
  assert.equal(code([...lines.slice(0, 2), ...lines.slice(3)]), "chain", "a middle line removed");
  assert.equal(code([lines[0], lines[2], lines[1], ...lines.slice(3)]), "chain", "two lines swapped");
  assert.equal(code(lines.map((l, i) => (i === 2 ? l.replace('"t":1000', '"t":999') : l))), "chain", "a field changed");
  assert.equal(code(lines.map((l, i) => (i === 2 ? l.replace(H("b"), H("e")) : l))), "chain", "an identifier changed");
  assert.equal(code([...lines, lines[0]]), "chain", "a second genesis");
  assert.equal(code([...lines.slice(0, 3), "{not json"]), "format");
  assert.equal(code([]), "format");
  assert.equal(code(lines.slice(1)), "format", "no genesis first");
  // the tail removed is NOT detectable from the file alone: the database's applied position catches it (recovery.js)
  assert.equal(code(lines.slice(0, 3)), "accepted");
});

test("an append that never finished is ignored, cut off by the next append, and nothing else is lost", () => {
  const { ledger, dir } = fresh();
  ledger.initialize();
  ledger.append("scan_deleted", H("a"));
  const file = join(dir, "ledger.jsonl");
  writeFileSync(file, `${readFileSync(file, "utf8")}{"seq":2,"t":1000,"type":"scan_del`);
  assert.equal(ledger.read().partialTail, true);
  assert.equal(ledger.read().last, 1, "the half line does not count");
  const r = ledger.append("share_revoked", H("b"));
  assert.equal(r.seq, 2);
  assert.equal(ledger.read().partialTail, false);
  assert.equal(ledger.read().records.length, 3);
});

test("only hashes, types and times are written: no raw identifier, domain-separated so kinds never collide", () => {
  const { ledger, dir } = fresh();
  ledger.initialize();
  const raw = { user: "7f3c1a9e-1111-4222-8333-444455556666", scan: "scanSECRETid0123456789", share: "shareSECRETlink012345678" };
  ledger.append("user_purged", hashId("user", raw.user));
  ledger.append("scan_deleted", hashId("scan", raw.scan));
  ledger.append("share_revoked", hashId("share", raw.share));
  const text = readFileSync(join(dir, "ledger.jsonl"), "utf8");
  for (const v of Object.values(raw)) assert.ok(!text.includes(v), `${v} must not appear`);
  assert.notEqual(hashId("user", "x"), hashId("share", "x"));
  for (const line of text.trim().split("\n").slice(1)) {
    const r = JSON.parse(line);
    assert.deepEqual(Object.keys(r).filter((k) => !["seq", "t", "type", "h", "prev", "nonce", "purgeAt", "reason"].includes(k)), [], "no unexpected field");
    assert.match(r.h, /^[0-9a-f]{64}$/);
  }
});

test("retention: pruning drops only the oldest records, the chain still verifies, and appending carries on", () => {
  const { ledger, clock } = fresh({ t: 100 });
  ledger.initialize();
  for (const [i, h] of ["a", "b", "c", "d", "e"].entries()) {
    clock.t = 100 + i * 100;
    ledger.append("scan_deleted", H(h));
  }
  const before = ledger.read();
  assert.equal(ledger.prune(0), 0, "nothing is older than the cutoff");
  assert.equal(ledger.prune(350), 3, "records at t=100,200,300 go");
  const after = ledger.read();
  assert.equal(after.id, before.id, "same ledger");
  assert.equal(after.last, 5, "sequence numbers are not renumbered");
  assert.deepEqual(after.records.slice(1).map((r) => r.h), [H("d"), H("e")]);
  clock.t = 900;
  assert.equal(ledger.append("scan_deleted", H("f")).seq, 6);
  assert.equal(ledger.read().records.length, 4);
});
