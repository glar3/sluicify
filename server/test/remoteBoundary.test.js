import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";
import { createRemoteScanner } from "../src/scanner/remoteScan.js";
import { newTicketKeys, parsePublicKey } from "../src/scanner/protocol.js";
import { createScannerService } from "../src/scanner/service.js";

// The signed-in path through the REAL boundary: the app's client -> a socket -> the scanner's handler
// (with the browser faked) -> the answer validated and rebuilt -> redacted, saved, reopened, shared and
// viewed publicly. The result must equal what the same capture produces when injected directly, which
// is what proves the isolation work left scan, report and share behavior unchanged.

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

const keys = newTicketKeys();
const pub = parsePublicKey(keys.pub);
let n = 0;
const socketPath = () => (process.platform === "win32" ? `\\\\.\\pipe\\sluicify-boundary-${process.pid}-${n++}` : join(mkdtempSync(join(tmpdir(), "sluicify-sock-")), "s.sock"));

async function boundary() {
  const path = socketPath();
  const server = createScannerService({ scan: fakeScanner(), ready: () => true, publicKey: () => pub, maxConcurrent: 1 });
  await new Promise((r) => server.listen(path, r));
  return { scanner: createRemoteScanner({ socketPath: path, privateKey: keys.privateKey }), close: () => new Promise((r) => (server.close(r), server.closeAllConnections())) };
}

// Everything that legitimately differs between two runs (ids and clocks) is dropped before comparing.
const strip = (o) => {
  const { id: _id, scannedAt: _s, capturedAt: _c, expiresAt: _e, freshUntil: _f, ...rest } = o;
  return rest;
};
// Where two values first differ, as a path (the assertion output for big objects hides it).
function firstDiff(a, b, path = "$") {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff(a[k], b[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}
const same = (a, b, what) => assert.equal(firstDiff(a, b), null, what);
const URL1 = "https://93.184.215.14/page?token=SECRET-QUERY";

async function run({ scanner }) {
  const clock = { now: Date.UTC(2026, 10, 15, 12) };
  const app = await startApp({ fake, scanner, clock, config: { dailyUserScanLimit: 1000 } });
  const a = client(app.base);
  await signIn(a, fake, "google", { sub: "boundary-user" });
  const scanned = await (await a.request("/api/scan", { method: "POST", body: { url: URL1 } })).json();
  const reopened = await (await a.request(`/api/scans/${scanned.id}`)).json();
  const share = await (await a.request(`/api/scans/${scanned.id}/shares`, { method: "POST", body: { hours: 24 } })).json();
  const viewed = await (await client(app.base).request("/api/shared", { method: "POST", body: { id: share.id } })).json();
  const saved = app.db.prepare("SELECT snapshot, bytes FROM scans WHERE id = ?").get(scanned.id);
  await app.close();
  return { scanned, reopened, viewed, snapshot: JSON.parse(saved.snapshot) };
}

test("a signed-in scan through the real scanner boundary saves, reopens, shares and views exactly like the direct path", async () => {
  const direct = await run({ scanner: fakeScanner() });
  const b = await boundary();
  const remote = await run({ scanner: b.scanner });
  await b.close();

  assert.ok(direct.scanned.id && remote.scanned.id);
  assert.equal(remote.scanned.saved, true);
  same(strip(remote.scanned), strip(direct.scanned), "the scan response");
  same(strip(remote.reopened), strip(direct.reopened), "the saved scan, reopened");
  same(remote.snapshot, direct.snapshot, "the stored snapshot");
  same(strip(remote.viewed.share), strip(direct.viewed.share), "the public shared copy");

  // and the redaction guarantees still hold on what crossed the boundary
  const everything = JSON.stringify(remote);
  for (const secret of ["SECRET-QUERY", "SECRET-TOKEN", "SECRET-COOKIE-VALUE", "SECRET-BEARER", "SECRET-CUSTOM", "SECRET-SESSION", "SECRET-FRAGMENT", "SECRET-SIG"]) {
    assert.ok(!everything.includes(secret), `${secret} must not appear anywhere`);
  }
});
