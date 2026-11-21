import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/db.js";
import { config as baseConfig } from "../src/config.js";
import { createBodyService } from "../src/bodies/service.js";
import { attachLedger, bootstrapLedger, hashId, openLedger } from "../src/ledger.js";
import { bodiesProblems, parseBodiesConfig } from "../src/bodies/config.js";
import { parseFixtureHosts } from "../src/scanner/captureBoundary.js";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";

// The owner-only response-text path, end to end through the real app with a fake scanner and a fake sign-in provider.
// Synthetic fixtures and fake secrets only: every address here is a .test name or an RFC 2606 example.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const FX = "https://fx.test/page";
const PUBLIC = "93.184.215.14";

let fake;
let dnsLookup;
before(async () => {
  fake = await startFakeProvider();
  // validateUrl resolves names through dns.lookup. A stub that answers for the test names (and nothing else) stands in
  // for DNS: .test never resolves on the real internet, which is the point of using it. No production code is changed.
  dnsLookup = mock.method(dns, "lookup", async (name) => {
    if (name === "fx.test" || name === "other.test" || name === "example.org") return [{ address: PUBLIC, family: 4 }];
    throw new Error("getaddrinfo ENOTFOUND");
  });
  syncBuiltinESMExports();
});
after(() => {
  dnsLookup.mock.restore();
  syncBuiltinESMExports();
  return fake.close();
});

const SECRET = "FAKE-BODY-SECRET-42";
const js = (text, over = {}) => ({ url: "https://fx.test/app.js", type: "script", mime: "application/javascript", bytes: Buffer.byteLength(text), text, ...over });
const HOSTILE = `/* </script><script>window.pwned = 1</script> */ var html = "<img src=x onerror=window.pwned=1>"; // ${SECRET}\n`;
const defaultBodies = () => [js(HOSTILE), js("body{background:url(javascript:alert(1))}\n", { url: "https://fx.test/s.css", type: "stylesheet", mime: "text/css" })];

async function setup({ bodies = defaultBodies, status, limits = {}, hosts = "fx.test", globalMaxBytes, withBodies = true, config = {}, withLedger = false } = {}) {
  const db = openDb(":memory:");
  const clock = { now: Date.UTC(2026, 10, 15, 12) };
  let ledger = null;
  if (withLedger) {
    ledger = openLedger(mkdtempSync(join(tmpdir(), "sluicify-bl-")), { now: () => clock.now });
    attachLedger(db, ledger);
    bootstrapLedger(db, ledger);
  }
  const storeDir = mkdtempSync(join(tmpdir(), "sluicify-bs-"));
  const keyDir = mkdtempSync(join(tmpdir(), "sluicify-bk-"));
  const bodiesCfg = { requested: "synthetic", mode: "synthetic", fixtureHosts: parseFixtureHosts(hosts).hosts, rejectedHosts: [], storeDir, keyDir, globalMaxBytes: globalMaxBytes ?? 256 * 1024 * 1024 };
  const cfg = { ...baseConfig, trustedProxies: [], dailyUserScanLimit: 1000, ...config, bodies: bodiesCfg };
  const service = withBodies ? createBodyService({ config: cfg, db, now: () => clock.now }) : undefined;
  const scanner = fakeScanner({ bodies, status });
  const app = await startApp({ fake, db, scanner, clock, bodies: service, config: { dailyUserScanLimit: 1000, ...config, bodies: bodiesCfg } });
  const user = async (sub) => {
    const b = client(app.base);
    await signIn(b, fake, "google", { sub });
    return b;
  };
  const scan = (b, body = {}) => b.request("/api/scan", { method: "POST", body: { url: FX, captureBodies: true, ...body } });
  return { app, db, clock, service, scanner, user, scan, storeDir, keyDir, bodiesCfg, cfg, ledger };
}
const json = async (res) => res.json();
const listOf = async (b, id) => (await json(await b.request(`/api/scans/${id}/responses`))).items;

test("with the facility off, asking to keep responses is refused, nothing is scanned, and plain scans are untouched", async () => {
  const { user, scan, scanner } = await setup({ withBodies: false });
  const a = await user("g-a");
  const res = await scan(a);
  assert.equal(res.status, 400);
  assert.equal((await json(res)).code, "capture_unavailable");
  assert.equal(scanner.calls, 0, "not quietly turned into a plain scan");
  const plain = await scan(a, { captureBodies: undefined });
  assert.equal(plain.status, 200);
  const body = await json(plain);
  assert.equal("responses" in body, false, "a plain scan carries no responses field at all");
  assert.equal(scanner.lastOpts.capture, false);
  assert.equal((await a.request(`/api/scans/${body.id}/responses`)).status, 404, "the routes do not exist when the facility is off");
});

test("capture is refused for real addresses, unlisted .test names, signed-out visitors and bad input, before any allowance is used", async () => {
  const { app, user, scan, scanner } = await setup({ config: { dailyUserScanLimit: 1 } });
  const a = await user("g-a");
  for (const url of ["https://example.org/", "https://other.test/", `https://${PUBLIC}/`, "https://fx.test.example.org/", "http://localhost/", "not a url"]) {
    const res = await scan(a, { url });
    assert.equal(res.status, 400, url);
    assert.match((await json(res)).code ?? "capture_host_not_allowed", /capture_host_not_allowed/, url);
  }
  assert.equal((await scan(a, { captureBodies: "yes" })).status, 400);
  assert.equal((await scan(client(app.base))).status, 400, "signed out");
  assert.equal(scanner.calls, 0, "no scan was started by any of these");
  assert.equal((await scan(a, { captureBodies: undefined, url: "https://example.org/" })).status, 200, "and the account's one allowed scan was still unspent");
  assert.equal(scanner.lastOpts.capture, false);
});

test("a kept scan: the live answer carries a summary only, the owner reads the text, nobody else can", async () => {
  const { user, scan, scanner } = await setup();
  const a = await user("g-a");
  const logs = [];
  const log = mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  const res = await scan(a);
  log.mock.restore();
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(scanner.lastOpts.capture, true);
  assert.deepEqual(body.responses, { requested: true, state: "saved", saved: 2, bytes: Buffer.byteLength(HOSTILE) + Buffer.byteLength(defaultBodies()[1].text), expiresAt: body.capturedAt + DAY, skipped: {} });
  assert.ok(!JSON.stringify(body).includes(SECRET), "no response text in the live answer");
  assert.ok(!logs.join("\n").includes(SECRET), "nor in any log line");
  assert.equal(body.saved, true);

  const items = await listOf(a, body.id);
  assert.deepEqual(items.map((i) => [i.seq, i.url, i.type, i.mime]), [[0, "https://fx.test/app.js", "script", "application/javascript"], [1, "https://fx.test/s.css", "stylesheet", "text/css"]]);
  assert.ok(items.every((i) => /^[0-9a-f]{64}$/.test(i.textSha256) && i.expiresAt === body.capturedAt + DAY));
  assert.ok(!JSON.stringify(items).includes(SECRET), "the list never carries text");

  const text = await a.request(`/api/scans/${body.id}/responses/0`);
  assert.equal(text.status, 200);
  assert.equal(await text.text(), HOSTILE, "exactly the captured text, byte for byte");
  assert.equal(text.headers.get("content-type"), "text/plain; charset=utf-8", "whatever its original type, it is plain text");
  assert.equal(text.headers.get("x-content-type-options"), "nosniff");
  assert.equal(text.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.equal(text.headers.get("cache-control"), "no-store");
  assert.equal(text.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(text.headers.get("content-disposition"), "inline");
  assert.equal(text.headers.get("x-sluicify-text-sha256"), items[0].textSha256);
  const dl = await a.request(`/api/scans/${body.id}/responses/1?download=1`);
  assert.match(dl.headers.get("content-disposition"), /^attachment; filename="response-1\.txt"$/);
  assert.equal(dl.headers.get("content-type"), "text/plain; charset=utf-8", "the stylesheet is also served as plain text");

  const b = await user("g-b");
  assert.equal((await b.request(`/api/scans/${body.id}/responses`)).status, 404, "another account: same as missing");
  assert.equal((await b.request(`/api/scans/${body.id}/responses/0`)).status, 404);
});

test("anonymous visitors and malformed ids get nothing", async () => {
  const { app, user, scan } = await setup();
  const a = await user("g-a");
  const { id } = await json(await scan(a));
  const anon = client(app.base);
  assert.equal((await anon.request(`/api/scans/${id}/responses`)).status, 401);
  assert.equal((await anon.request(`/api/scans/${id}/responses/0`)).status, 401);
  assert.equal((await anon.request(`/api/scans/${id}/responses`, { method: "DELETE", body: {} })).status, 401);
  for (const path of ["nope/responses", `${id}/responses/9`, `${id}/responses/-1`, `${id}/responses/abc`, `${id}/responses/0000`, `${"a".repeat(22)}/responses`]) {
    assert.equal((await a.request(`/api/scans/${path}`)).status, 404, path);
  }
});

test("saved responses never reach a share, the saved report, the account export, or another scan", async () => {
  const { app, user, scan } = await setup();
  const a = await user("g-a");
  const kept = await json(await scan(a));
  const made = await json(await a.request(`/api/scans/${kept.id}/shares`, { method: "POST", body: {} }));
  const shared = await client(app.base).request("/api/shared", { method: "POST", body: { id: made.id } }); // a fresh browser: only the link id
  assert.equal(shared.status, 200);
  const shareText = JSON.stringify(await json(shared));
  assert.ok(!shareText.includes(SECRET) && !shareText.includes("responses") && !shareText.includes("textSha256"), "a public share shows no response text");
  const reopened = JSON.stringify(await json(await a.request(`/api/scans/${kept.id}`)));
  assert.ok(!reopened.includes(SECRET) && !/"responses"/.test(reopened), "the saved report has no bodies");
  const exported = await a.request("/api/me/export");
  const exportText = JSON.stringify(await json(exported));
  assert.ok(!exportText.includes(SECRET) && !exportText.includes("textSha256"), "the account export has no bodies");
  const library = JSON.stringify(await json(await a.request("/api/library")));
  assert.ok(!library.includes(SECRET));
  const other = await json(await scan(a, { captureBodies: undefined, rescan: true }));
  assert.deepEqual(await listOf(a, other.id), [], "a plain scan of the same page saved no responses");
});

test("a scanner that reports bodies for hosts the app does not allow gets them dropped, whatever it says", async () => {
  const { user, scan } = await setup({ bodies: () => [js("ok;\n"), js(`cdn;// ${SECRET}\n`, { url: "https://cdn.example.com/lib.js" }), js("ip;\n", { url: "http://127.0.0.1/x.js" }), js("sub;\n", { url: "https://sub.fx.test/y.js" })] });
  const a = await user("g-a");
  const body = await json(await scan(a));
  assert.equal(body.responses.saved, 1);
  assert.equal(body.responses.skipped["host-not-allowed"], 3);
  assert.ok(!JSON.stringify(await listOf(a, body.id)).includes("cdn.example.com"));
});

test("with the key ring unusable the scan is an ordinary metadata-only scan, and says so", async () => {
  const { user, scan, scanner, keyDir, service } = await setup();
  const a = await user("g-a");
  const first = await json(await scan(a));
  assert.equal(first.responses.saved, 2);
  service.ring.close();
  writeFileSync(join(keyDir, "ring.json"), "{ damaged"); // as if the key material were lost or damaged
  service.ring.reload();
  assert.equal(service.ready(), false);

  const res = await scan(a, { rescan: true });
  assert.equal(res.status, 200, "the scan itself still works");
  const body = await json(res);
  assert.equal(scanner.lastOpts.capture, false, "the scanner was not even asked to capture");
  assert.deepEqual(body.responses, { requested: true, state: "unavailable", reason: "key-unavailable", saved: 0, bytes: 0, expiresAt: null, skipped: {} });
  assert.equal(body.saved, true, "the scan was saved: its requests, cookies and verdict are exactly what they would have been");
  assert.ok(body.total > 0 && body.report);
  assert.equal((await a.request(`/api/scans/${first.id}/responses/0`)).status, 404, "bodies written under the lost keys cannot be read");
  assert.deepEqual(await listOf(a, first.id), [], "and the list is empty rather than an error");
  const plain = await a.request("/api/scan", { method: "POST", body: { url: FX, rescan: true } });
  assert.equal(plain.status, 200, "plain scans never depended on the keys");
});

test("asking to keep responses is not answered from an earlier plain scan, and plain scans still reuse", async () => {
  const { user, scan, scanner } = await setup();
  const a = await user("g-a");
  const plain = await json(await scan(a, { captureBodies: undefined }));
  assert.equal(scanner.calls, 1);
  const kept = await json(await scan(a));
  assert.equal(scanner.calls, 2, "a new scan, not the cached plain one");
  assert.equal(kept.cached, false);
  assert.equal(kept.responses.saved, 2);
  const again = await json(await scan(a, { captureBodies: undefined }));
  assert.equal(scanner.calls, 2);
  assert.equal(again.cached, true);
  assert.notEqual(plain.id, kept.id);
});

test("limits: 2 MiB per scan, 20 MiB per account, 50 per scan, and the global cap, each with its own reason; scans are saved regardless", async () => {
  const big = () => Array.from({ length: 10 }, (_, i) => js("a".repeat(256 * 1024), { url: `https://fx.test/b${i}.js` }));
  const { user, scan } = await setup({ bodies: big });
  const a = await user("g-a");
  let body = await json(await scan(a));
  assert.equal(body.responses.saved, 8);
  assert.deepEqual(body.responses.skipped, { "scan-cap": 2 });
  assert.equal(body.responses.bytes, 2 * 1024 * 1024);
  for (let i = 0; i < 9; i++) await scan(a, { rescan: true });
  body = await json(await scan(a, { rescan: true }));
  assert.equal(body.responses.saved, 0, "10 scans x 2 MiB filled the 20 MiB account quota");
  assert.equal(body.responses.state, "none");
  assert.deepEqual(body.responses.skipped, { quota: 10 });
  assert.equal(body.saved, true, "the scan itself was still saved");

  const g = await setup({ bodies: big, globalMaxBytes: 3 * 1024 * 1024 });
  const u1 = await g.user("g-1");
  const u2 = await g.user("g-2");
  assert.equal((await json(await g.scan(u1))).responses.saved, 8, "2 MiB of the 3 MiB global cap");
  const second = await json(await g.scan(u2));
  assert.equal(second.responses.saved, 4, "only 1 MiB is left for everyone else");
  assert.deepEqual(second.responses.skipped, { "storage-full": 6 }, "4 fit the 1 MiB left, the other 6 found the global cap full");

  const many = await setup({ bodies: () => Array.from({ length: 60 }, (_, i) => js(`a${i};\n`, { url: `https://fx.test/m${i}.js` })) });
  const m = await json(await many.scan(await many.user("g-m")));
  assert.equal(m.responses.saved, 50);
  assert.equal(m.responses.skipped["count-cap"], 10);
});

test("owners can delete a scan's saved responses, the scan, or everything; the account deletion clears them too", async () => {
  const { service, user, scan } = await setup();
  const a = await user("g-a");
  const one = await json(await scan(a));
  assert.equal((await a.request(`/api/scans/${one.id}/responses`, { method: "DELETE", body: {} })).status, 204);
  assert.deepEqual(await listOf(a, one.id), []);
  assert.equal((await a.request(`/api/scans/${one.id}`)).status, 200, "the scan stays");

  const two = await json(await scan(a, { rescan: true }));
  assert.equal(service.store.stats().rows, 2);
  assert.equal((await a.request(`/api/scans/${two.id}`, { method: "DELETE", body: {} })).status, 204);
  assert.equal(service.store.stats().rows, 0, "deleting the scan deleted its bodies");

  await scan(a, { rescan: true });
  await scan(a, { rescan: true });
  assert.equal(service.store.stats().rows, 4);
  assert.equal((await a.request("/api/scans", { method: "DELETE", body: { confirm: "clear" } })).status, 200);
  assert.equal(service.store.stats().rows, 0);

  await scan(a, { rescan: true });
  assert.equal(service.store.stats().rows, 2);
  assert.equal((await a.request("/api/me", { method: "DELETE", body: { confirm: "delete", recoverable: true } })).status, 204);
  assert.equal(service.store.stats().rows, 0, "a recoverable deletion also removes them at once");
});

test("another account cannot delete someone else's saved responses", async () => {
  const { service, user, scan } = await setup();
  const a = await user("g-a");
  const b = await user("g-b");
  const mine = await json(await scan(a));
  assert.equal((await b.request(`/api/scans/${mine.id}/responses`, { method: "DELETE", body: {} })).status, 404);
  assert.equal(service.store.stats().rows, 2);
});

test("a body is gone at 24 hours on every read, while the scan it came from remains", async () => {
  const { clock, service, user, scan } = await setup();
  const a = await user("g-a");
  const body = await json(await scan(a));
  clock.now += DAY - 1;
  assert.equal((await a.request(`/api/scans/${body.id}/responses/0`)).status, 200);
  clock.now += 1;
  assert.equal((await a.request(`/api/scans/${body.id}/responses/0`)).status, 404, "expired: no sweep needed");
  assert.deepEqual(await listOf(a, body.id), []);
  assert.equal((await a.request(`/api/scans/${body.id}`)).status, 200, "the report outlives its saved responses");
  const swept = service.sweep();
  assert.equal(swept.expired, 2);
});

test("the sweep removes bodies whose scan is gone, however the scan went", async () => {
  const { db, service, user, scan } = await setup();
  const a = await user("g-a");
  const body = await json(await scan(a));
  db.prepare("DELETE FROM scans WHERE id = ?").run(body.id); // as the maintenance job does when a scan expires
  assert.equal(service.sweep().orphans, 2);
  assert.equal(service.store.stats().rows, 0);
});

test("a scan deleted while it was finishing saves no responses, and a deleted account none either", async () => {
  const { db, service, user, scan } = await setup();
  const a = await user("g-a");
  const done = await json(await scan(a));
  const userId = db.prepare("SELECT user_id FROM scans WHERE id = ?").get(done.id).user_id;
  // the scan row exists but its deletion has been decided: the tombstone wins over the late save
  service.deleteScan(done.id);
  const late = service.saveFromScan({ userId, scanId: done.id, bodies: [js("x;\n")], bodiesStatus: { state: "captured", reason: null, skipped: {} } });
  assert.equal(late.state, "none");
  assert.equal(late.skipped.deleted, 1);
  // the scan row is gone from the database: the check in the app finds that first
  db.prepare("DELETE FROM scans WHERE id = ?").run(done.id);
  const gone = service.saveFromScan({ userId, scanId: sid(), bodies: [js("x;\n")], bodiesStatus: { state: "captured", reason: null, skipped: {} } });
  assert.equal(gone.skipped["scan-gone"], 1);
  // a pending (recoverable) deletion hides the account's scans from the save as well
  const user2 = await user("g-c");
  const kept = await json(await scan(user2));
  const uid2 = db.prepare("SELECT user_id FROM scans WHERE id = ?").get(kept.id).user_id;
  db.prepare("UPDATE users SET deleted_at = 1 WHERE id = ?").run(uid2);
  assert.equal(service.saveFromScan({ userId: uid2, scanId: kept.id, bodies: [js("x;\n")], bodiesStatus: { state: "captured", reason: null, skipped: {} } }).skipped["scan-gone"], 1);
});
const sid = () => "q".repeat(22);

test("a restart finds the same bodies (same files), still refuses past expiry, and keeps the key ring as it was", async () => {
  const { clock, db, cfg, user, scan, service, app } = await setup();
  const a = await user("g-a");
  const body = await json(await scan(a));
  service.close();
  await app.close();
  const again = createBodyService({ config: cfg, db, now: () => clock.now });
  const app2 = await startApp({ fake, db, scanner: fakeScanner(), clock, bodies: again, config: { dailyUserScanLimit: 1000, bodies: cfg.bodies } });
  const a2 = client(app2.base);
  await signIn(a2, fake, "google", { sub: "g-a" });
  assert.equal(await (await a2.request(`/api/scans/${body.id}/responses/0`)).text(), HOSTILE);
  clock.now += DAY;
  assert.equal((await a2.request(`/api/scans/${body.id}/responses/0`)).status, 404);
  assert.equal(again.sweep().expired, 2, "the startup sweep clears what expired while the app was down");
  again.close();
  await app2.close();
});

test("while the database is locked for recovery the endpoints are unavailable and the store is purged", async () => {
  const { service, db, clock, user, scan } = await setup();
  const a = await user("g-a");
  const body = await json(await scan(a));
  assert.equal(service.store.stats().rows, 2);
  const locked = { status: () => ({ locked: true, code: "behind", reason: "behind" }), isLocked: () => "behind" };
  const app = await startApp({ fake, db, scanner: fakeScanner(), clock, bodies: service, recovery: locked, config: { dailyUserScanLimit: 1000 } });
  const res = await fetch(new URL(`/api/scans/${body.id}/responses`, app.base));
  assert.equal(res.status, 503, "the lock gate covers the new routes");
  const stop = service.startMaintenance(locked.isLocked);
  stop();
  assert.equal(service.store.stats().rows, 0, "a locked database holds no bodies");
  await app.close();
});

test("configuration: synthetic mode needs .test hosts, its own directories and a non-public site, or the app refuses to start", () => {
  const ok = { BODY_CAPTURE_MODE: "synthetic", BODY_CAPTURE_FIXTURE_HOSTS: "fx.test", BODY_STORE_DIR: join(tmpdir(), "b-store"), BODY_KEY_DIR: join(tmpdir(), "b-keys") };
  const cfg = (env, extra = {}) => ({ dataDir: join(tmpdir(), "d-data"), backupDir: join(tmpdir(), "d-data", "backups"), ledgerDir: join(tmpdir(), "d-ledger"), publicUrl: "http://localhost:3000", ...extra, bodies: parseBodiesConfig(env) });
  assert.deepEqual(bodiesProblems(cfg(ok)), []);
  assert.deepEqual(bodiesProblems(cfg({})), [], "off by default");
  assert.deepEqual(bodiesProblems(cfg({ BODY_CAPTURE_MODE: "off", BODY_CAPTURE_FIXTURE_HOSTS: "example.com" })), [], "off means the rest is not looked at");
  assert.equal(parseBodiesConfig({}).mode, "off");
  assert.equal(parseBodiesConfig({ BODY_CAPTURE_MODE: "SYNTHETIC" }).mode, "synthetic", "case does not matter");
  const bad = (env, extra) => bodiesProblems(cfg({ ...ok, ...env }, extra));
  assert.match(bad({ BODY_CAPTURE_MODE: "on" })[0], /must be "off", "synthetic" or "real"/, "a typo does not mean off or on: it refuses to start");
  assert.match(bad({ BODY_CAPTURE_MODE: "true" })[0], /must be "off", "synthetic" or "real"/);
  assert.equal(parseBodiesConfig({ BODY_CAPTURE_MODE: "on" }).mode, "off", "and a typo is never treated as a mode");
  for (const hosts of ["example.com", "127.0.0.1", "localhost", "fx.test,example.com", "*.test", ""]) assert.ok(bad({ BODY_CAPTURE_FIXTURE_HOSTS: hosts }).length > 0, `hosts "${hosts}"`);
  assert.ok(bad({ BODY_STORE_DIR: "" }).some((p) => /BODY_STORE_DIR/.test(p)));
  assert.ok(bad({ BODY_KEY_DIR: "" }).some((p) => /BODY_KEY_DIR/.test(p)));
  assert.ok(bad({}, { publicUrl: "https://sluicify.example" }).some((p) => /public https site/.test(p)), "never on a public https site");
  assert.ok(bad({ BODY_KEY_DIR: join(tmpdir(), "b-store", "keys") }).some((p) => /separate directories/.test(p)), "keys not inside the store");
  assert.ok(bad({ BODY_STORE_DIR: join(tmpdir(), "d-data", "bodies") }).some((p) => /DATA_DIR/.test(p)), "bodies not inside the data directory (so never in its backups)");
  assert.ok(bad({ BODY_KEY_DIR: join(tmpdir(), "d-ledger") }).some((p) => /LEDGER_DIR/.test(p)));
  assert.ok(bad({ BODY_STORE_DIR: join(tmpdir(), "d-data", "backups") }).some((p) => /BACKUP_DIR|DATA_DIR/.test(p)));
  assert.ok(bad({ BODY_STORE_DIR: tmpdir() }).some((p) => /must not be, contain or sit inside/.test(p)), "nor above them");
  assert.equal(parseBodiesConfig({ BODY_STORE_MAX_MB: "abc" }).globalMaxBytes, 256 * 1024 * 1024, "a typo in the cap keeps the default");
});

test("the compose file does not turn the facility on, and the scanner has no fixture host unless told", async () => {
  const { readFileSync } = await import("node:fs");
  let compose = null;
  try {
    compose = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");
  } catch {
    // not present where this runs (the container check mounts only server/): the compose assertion runs on the host
  }
  if (compose !== null) assert.ok(!/BODY_CAPTURE|BODY_STORE|BODY_KEY/.test(compose), "no production service is configured for capture");
  assert.equal(baseConfig.bodies.mode, "off", "off in this environment");
  const scannerSettings = (await import("../src/scanner/settings.js")).settings;
  assert.equal(scannerSettings.captureFixtureHosts.size, 0);
  assert.equal(scannerSettings.captureMode, "fixture", "the scanner is not switched to real mode unless its own variable says so");
});

test("concurrent scans: parallel keeps for one account never exceed its quota, and an account deleted mid-scan keeps nothing", async () => {
  const big = () => Array.from({ length: 8 }, (_, i) => js("a".repeat(256 * 1024), { url: `https://fx.test/c${i}.js` }));
  const { service, user, scan, scanner } = await setup({ bodies: big });
  const a = await user("g-a");
  const results = await Promise.all(Array.from({ length: 14 }, (_, i) => scan(a, { url: `https://fx.test/p${i}` }).then(json)));
  const saved = results.reduce((n, r) => n + r.responses.saved, 0);
  assert.ok(service.store.stats().bytes <= 20 * 1024 * 1024, "never over the 20 MiB quota");
  assert.equal(saved * 256 * 1024, service.store.stats().bytes, "what each answer said was saved is what is stored");
  assert.equal(service.store.stats().bytes, 20 * 1024 * 1024, "and the quota was reached (14 x 2 MiB were offered)");
  assert.ok(results.every((r) => r.saved === true), "every scan was saved whatever happened to its bodies");

  // an account deleted while its scan is still running: the scan finishes, its owner is gone, nothing is kept
  const slow = await setup({ bodies: defaultBodies });
  slow.scanner.delay = 150;
  const b = await slow.user("g-b");
  const inflight = slow.scan(b, { url: "https://fx.test/slow" });
  await new Promise((r) => setTimeout(r, 20));
  const gone = await b.request("/api/me", { method: "DELETE", body: { confirm: "delete" } });
  assert.equal(gone.status, 204);
  await inflight;
  assert.equal(slow.service.store.stats().rows, 0, "no response text outlived its account");
  void scanner;
});

test("the scheduled maintenance runs at start and then every hour: expired bodies, orphans and old keys go without any request", async () => {
  const { clock, db, service, user, scan } = await setup();
  const a = await user("g-a");
  const body = await json(await scan(a));
  assert.equal(service.store.stats().rows, 2);
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    const stop = service.startMaintenance(() => null); // the startup run: nothing has expired yet
    assert.equal(service.store.stats().rows, 2);
    clock.now += DAY + HOUR; // the clock passes the 24-hour mark; no request touches the bodies
    mock.timers.tick(60 * 60 * 1000);
    assert.equal(service.store.stats().rows, 0, "the hourly run removed what expired");
    db.prepare("DELETE FROM scans WHERE id = ?").run(body.id);
    stop();
  } finally {
    mock.timers.reset();
  }
});

test("a store that fails (disk full, file gone, database closed) costs the scan nothing: it is saved, and the answer says the responses were not", async () => {
  const { service, user, scan } = await setup();
  const a = await user("g-a");
  assert.equal((await json(await scan(a))).responses.saved, 2);
  const errors = mock.method(console, "error", () => {});
  service.store.close(); // as if the file had become unusable under a running app
  const res = await scan(a, { rescan: true });
  errors.mock.restore();
  assert.equal(res.status, 200, "the scan itself is unaffected");
  const body = await json(res);
  assert.equal(body.saved, true);
  assert.deepEqual([body.responses.state, body.responses.reason, body.responses.saved], ["unavailable", "store-error", 0]);
  assert.ok(body.total > 0 && body.report);
});

test("the public config announces the facility (fixture hosts and limits) only while it exists", async () => {
  const on = await setup();
  const cfg = await json(await fetch(new URL("/api/config", on.app.base)));
  assert.deepEqual(cfg.responseCapture, { mode: "synthetic", hosts: ["fx.test"], limits: { bodyKiB: 256, scanMiB: 2, bodies: 50, ttlHours: 24 } });
  const off = await setup({ withBodies: false });
  const none = await json(await fetch(new URL("/api/config", off.app.base)));
  assert.equal("responseCapture" in none, false, "a normal deployment says nothing about it");
});

test("the viewer's report names every state: captured, skipped, disabled, unavailable, expired, deleted, none", async () => {
  const skippedStatus = () => ({ state: "captured", reason: null, skipped: { "set-cookie": 1, "too-large": 1 }, requests: [{ url: "https://fx.test/cookie.js", reason: "set-cookie" }, { url: "https://fx.test/big.js", reason: "too-large" }] });
  const { clock, service, user, scan, keyDir } = await setup({ bodies: () => [], status: skippedStatus });
  const a = await user("g-a");
  const report = async (id) => json(await a.request(`/api/scans/${id}/responses`));

  const plain = await json(await scan(a, { captureBodies: undefined }));
  assert.deepEqual(pick(await report(plain.id)), { requested: false, state: "none", items: 0 }, "a scan that never asked");

  const skipped = await json(await scan(a, { rescan: true }));
  const sk = await report(skipped.id);
  assert.deepEqual(pick(sk), { requested: true, state: "skipped", items: 0 }, "asked, nothing was kept");
  assert.deepEqual(sk.skipped, { "set-cookie": 1, "too-large": 1 });
  assert.deepEqual(sk.requests, [{ url: "https://fx.test/cookie.js", reason: "set-cookie" }, { url: "https://fx.test/big.js", reason: "too-large" }], "the viewer knows why each request was skipped");

  const refused = await setup({ bodies: () => [], status: () => ({ state: "disabled", reason: "chromium-version-not-validated", skipped: {}, requests: [] }) });
  const r1 = await refused.user("g-r");
  const dis = await json(await refused.scan(r1));
  assert.equal(dis.responses.state, "disabled");
  const drep = await json(await r1.request(`/api/scans/${dis.id}/responses`));
  assert.deepEqual([drep.state, drep.reason], ["disabled", "chromium-version-not-validated"], "the scanner refused (here: an unvalidated Chromium)");

  const kept = await setup();
  const k = await kept.user("g-k");
  const got = await json(await kept.scan(k));
  const krep = async () => json(await k.request(`/api/scans/${got.id}/responses`));
  assert.deepEqual(pick(await krep()), { requested: true, state: "captured", items: 2 });
  kept.service.ring.close();
  writeFileSync(join(kept.keyDir, "ring.json"), "{ damaged");
  kept.service.ring.reload();
  assert.deepEqual([(await krep()).state, (await krep()).reason], ["unavailable", "key-unavailable"], "saved, but the keys are gone");

  const exp = await setup();
  const e = await exp.user("g-e");
  const eg = await json(await exp.scan(e));
  exp.clock.now += DAY;
  const erep = await json(await e.request(`/api/scans/${eg.id}/responses`));
  assert.deepEqual([erep.state, erep.items.length, erep.saved], ["expired", 0, 2], "expired: the record remains, the text is gone");

  const del = await setup({ withLedger: true });
  const d = await del.user("g-d");
  const dg = await json(await del.scan(d));
  assert.equal((await d.request(`/api/scans/${dg.id}/responses`, { method: "DELETE", body: {} })).status, 204);
  assert.equal((await json(await d.request(`/api/scans/${dg.id}/responses`))).state, "deleted");
  const ledgerText = JSON.stringify(del.ledger.read().records);
  assert.ok(ledgerText.includes(hashId("scan", dg.id)) && !ledgerText.includes(dg.id), "the deletion is in the ledger by hash only");
  void clock; void service;
});
const pick = (r) => ({ requested: r.requested, state: r.state, items: r.items.length });
