import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/db.js";
import { config as baseConfig } from "../src/config.js";
import { createBodyService } from "../src/bodies/service.js";
import { bodiesProblems, parseBodiesConfig } from "../src/bodies/config.js";
import { VALIDATED_CHROMIUM, captureGate, isRealCaptureUrl, keepAllowed, parseFixtureHosts, parseScannerCaptureMode } from "../src/scanner/captureBoundary.js";
import { isBlockedLiteralHost } from "../src/middleware/validateUrl.js";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";

// Real mode: capture for ordinary public sites. Built and OFF everywhere; these tests prove what it would and would not
// keep, and that it needs both the app and the scanner switched on. No real site is contacted: DNS is stubbed and the
// scanner is a fake that applies the real scanner's own gate. Fake secrets only.

const V = [...VALIDATED_CHROMIUM][0];
const PUBLIC_IP = "93.184.215.14";
const TARGET = "https://example.org/page";
const SECRET = "FAKE-REAL-MODE-SECRET-7";

let fake;
let dnsLookup;
before(async () => {
  fake = await startFakeProvider();
  dnsLookup = mock.method(dns, "lookup", async (name) => {
    if (name === "example.org" || name === "fx.test") return [{ address: PUBLIC_IP, family: 4 }];
    throw new Error("getaddrinfo ENOTFOUND");
  });
  syncBuiltinESMExports();
});
after(() => {
  dnsLookup.mock.restore();
  syncBuiltinESMExports();
  return fake.close();
});

test("real-mode addresses: ordinary public http(s) on the standard ports only", () => {
  for (const ok of ["https://example.org/a.js", "http://example.org/a.css", "https://cdn.example.com:443/x.js", "http://example.org:80/", `https://${PUBLIC_IP}/x.js`, "https://[2606:2800:220:1:248:1893:25c8:1946]/x.js", "https://EXAMPLE.org./x.js"]) {
    assert.ok(isRealCaptureUrl(ok), `${ok} may be kept`);
  }
  for (const no of [
    "http://10.0.0.5/x.js",
    "http://127.0.0.1/x.js",
    "http://169.254.169.254/latest",
    "http://192.168.1.1/x.js",
    "http://100.64.0.1/x.js",
    "http://[::1]/x.js",
    "http://[fc00::1]/x.js",
    "http://[::ffff:7f00:1]/x.js",
    "http://[64:ff9b::7f00:1]/x.js",
    "http://localhost/x.js",
    "http://app.localhost/x.js",
    "http://printer.local/x.js",
    "http://db.internal/x.js",
    "http://router.home.arpa/x.js",
    "http://nothing.invalid/x.js",
    "http://hidden.onion/x.js",
    "http://intranet/x.js",
    "https://example.org:8080/x.js",
    "https://user:pw@example.org/x.js",
    "ftp://example.org/x.js",
    "data:text/javascript,alert(1)",
    "blob:https://example.org/1",
    "javascript:alert(1)",
    "",
    `https://example.org/${"a".repeat(2100)}`,
  ]) {
    assert.ok(!isRealCaptureUrl(no), `${no.slice(0, 60)} is never kept`);
  }
  assert.ok(isBlockedLiteralHost("[::1]") && isBlockedLiteralHost("10.1.2.3") && !isBlockedLiteralHost(PUBLIC_IP) && !isBlockedLiteralHost("example.org"), "the literal check needs no DNS and passes names through");
});

test("the scanner's own switch: only the exact word real, never a typo, and never from the ticket", () => {
  for (const v of ["real", "REAL", " real "]) assert.equal(parseScannerCaptureMode(v), "real");
  for (const v of [undefined, "", "on", "true", "1", "synthetic", "reall", "real,fixture"]) assert.equal(parseScannerCaptureMode(v), "fixture", `${v} is not real mode`);
});

test("the scanner's gate in real mode: a public target and a validated Chromium; fixture mode is unchanged", () => {
  const gate = (over) => captureGate({ requested: true, mode: "real", hosts: new Set(), browserVersion: V, targetHost: "example.org", targetUrl: TARGET, ...over });
  assert.deepEqual(gate({}), { ok: true });
  assert.equal(gate({ requested: false }).reason, "not-requested");
  for (const t of ["http://127.0.0.1/", "http://localhost/", "https://example.org:8443/", "http://intranet/"]) assert.equal(gate({ targetUrl: t }).reason, "host-not-allowed", t);
  assert.equal(gate({ browserVersion: "999.0.0.0" }).reason, "chromium-version-not-validated", "the Chromium guard holds in real mode");
  // Fixture mode (the default) still never captures a real site, whatever the ticket says.
  assert.equal(captureGate({ requested: true, hosts: parseFixtureHosts("fx.test").hosts, browserVersion: V, targetHost: "example.org", targetUrl: TARGET }).reason, "host-not-allowed");
  assert.equal(captureGate({ requested: true, hosts: new Set(), browserVersion: V, targetHost: "example.org", targetUrl: TARGET }).reason, "capture-not-configured");
  // keepAllowed: the per-body rule. Fixture mode keeps only listed .test names; real mode never keeps a private address.
  const fx = { mode: "fixture", hosts: parseFixtureHosts("fx.test").hosts };
  assert.ok(keepAllowed(fx, "https://fx.test/a.js") && !keepAllowed(fx, "https://example.org/a.js"));
  assert.ok(keepAllowed({ mode: "real" }, "https://example.org/a.js") && !keepAllowed({ mode: "real" }, "http://10.0.0.5/a.js"));
});

test("configuration: real mode needs its own directories, may run on a public https site, and is never mixed with fixtures", () => {
  const dirs = { BODY_STORE_DIR: join(tmpdir(), "r-store"), BODY_KEY_DIR: join(tmpdir(), "r-keys") };
  const real = { BODY_CAPTURE_MODE: "real", ...dirs };
  const cfg = (env, extra = {}) => ({ dataDir: join(tmpdir(), "r-data"), backupDir: join(tmpdir(), "r-data", "backups"), ledgerDir: join(tmpdir(), "r-ledger"), publicUrl: "https://sluicify.example", ...extra, bodies: parseBodiesConfig(env) });
  assert.equal(parseBodiesConfig(real).mode, "real");
  assert.equal(parseBodiesConfig({ BODY_CAPTURE_MODE: "Real", ...dirs }).mode, "real", "case does not matter");
  assert.deepEqual(bodiesProblems(cfg(real)), [], "a public https site is what real mode is for");
  assert.ok(bodiesProblems(cfg({ ...real, BODY_STORE_DIR: "" })).some((p) => /BODY_STORE_DIR/.test(p)));
  assert.ok(bodiesProblems(cfg({ ...real, BODY_KEY_DIR: "" })).some((p) => /BODY_KEY_DIR/.test(p)));
  assert.ok(bodiesProblems(cfg({ ...real, BODY_CAPTURE_FIXTURE_HOSTS: "fx.test" })).some((p) => /must not be combined/.test(p)), "the two modes are never mixed");
  assert.ok(bodiesProblems(cfg({ ...real, BODY_KEY_DIR: join(tmpdir(), "r-store", "k") })).some((p) => /separate directories/.test(p)));
  assert.ok(bodiesProblems(cfg({ ...real, BODY_STORE_DIR: join(tmpdir(), "r-data", "bodies") })).some((p) => /DATA_DIR/.test(p)), "never inside the data directory, so never in its backups");
  assert.ok(bodiesProblems(cfg({ ...real, BODY_KEY_DIR: join(tmpdir(), "r-ledger") })).some((p) => /LEDGER_DIR/.test(p)));
  // Synthetic mode still refuses a public https site: real mode did not loosen it.
  const synthetic = { BODY_CAPTURE_MODE: "synthetic", BODY_CAPTURE_FIXTURE_HOSTS: "fx.test", ...dirs };
  assert.ok(bodiesProblems(cfg(synthetic)).some((p) => /public https site/.test(p)));
  assert.equal(baseConfig.bodies.mode, "off", "off in this environment");
});

// A fake scanner that behaves like the real one: its OWN mode decides, through the real gate and the real per-body rule.
// It reports a public script, a public stylesheet and three addresses real mode must never keep.
const offered = () => [
  { url: "https://cdn.example.com/lib.js", type: "script", mime: "application/javascript", text: `window.lib=1;// ${SECRET}\n` },
  { url: "https://example.org/site.css", type: "stylesheet", mime: "text/css", text: "body{color:red}\n" },
  { url: "http://10.0.0.5/internal.js", type: "script", mime: "application/javascript", text: "internal;\n" },
  { url: "https://example.org:8080/odd.js", type: "script", mime: "application/javascript", text: "odd;\n" },
  { url: "http://localhost/dev.js", type: "script", mime: "application/javascript", text: "dev;\n" },
].map((b) => ({ ...b, bytes: Buffer.byteLength(b.text) }));
const scannerIn = (scannerMode, { honest = true } = {}) => {
  const policy = scannerMode === "real" ? { mode: "real", hosts: new Set() } : { mode: "fixture", hosts: scannerMode === "fixture" ? parseFixtureHosts("fx.test").hosts : new Set() };
  const gateFor = (u) => captureGate({ requested: true, ...policy, browserVersion: V, targetHost: u.hostname, targetUrl: u.href });
  return fakeScanner({
    // honest: what the real scanner would hand back. Not honest: every body, whatever its own rule says (the app must not trust it).
    bodies: (u) => (gateFor(u).ok ? offered().filter((b) => !honest || keepAllowed(policy, b.url)) : []),
    status: (u) => (gateFor(u).ok ? { state: "captured", reason: null, skipped: {}, requests: [] } : { state: "disabled", reason: gateFor(u).reason, skipped: {}, requests: [] }),
  });
};

async function setup({ appMode, scanner }) {
  const db = openDb(":memory:");
  const clock = { now: Date.UTC(2026, 10, 15, 12) };
  const bodiesCfg = {
    requested: appMode,
    mode: appMode,
    fixtureHosts: appMode === "synthetic" ? parseFixtureHosts("fx.test").hosts : new Set(),
    rejectedHosts: [],
    storeDir: mkdtempSync(join(tmpdir(), "sluicify-rs-")),
    keyDir: mkdtempSync(join(tmpdir(), "sluicify-rk-")),
    globalMaxBytes: 256 * 1024 * 1024,
  };
  const cfg = { ...baseConfig, trustedProxies: [], dailyUserScanLimit: 1000, bodies: bodiesCfg };
  const service = appMode === "off" ? undefined : createBodyService({ config: cfg, db, now: () => clock.now });
  const app = await startApp({ fake, db, scanner, clock, bodies: service, config: { dailyUserScanLimit: 1000, bodies: bodiesCfg } });
  const user = async (sub) => {
    const b = client(app.base);
    await signIn(b, fake, "google", { sub });
    return b;
  };
  const scan = (b, body = {}) => b.request("/api/scan", { method: "POST", body: { url: TARGET, captureBodies: true, ...body } });
  return { app, service, scanner, user, scan };
}
const json = (res) => res.json();

test("both switches: text from a real site is kept only when the app AND the scanner are in real mode", async () => {
  const kept = {};
  for (const appMode of ["off", "synthetic", "real"]) {
    for (const scannerMode of ["off", "fixture", "real"]) {
      const s = await setup({ appMode, scanner: scannerIn(scannerMode) });
      const a = await s.user(`g-${appMode}-${scannerMode}`);
      const res = await s.scan(a);
      let saved = 0;
      if (res.status === 200) {
        const body = await json(res);
        saved = body.responses?.saved ?? 0;
        if (s.service) saved = (await json(await a.request(`/api/scans/${body.id}/responses`))).items.length;
      } else {
        assert.equal(res.status, 400, `${appMode}/${scannerMode}: an ask that cannot be honoured is refused, never a quiet plain scan`);
        assert.equal(s.scanner.calls, 0, `${appMode}/${scannerMode}: refused before any scan ran`);
      }
      kept[`${appMode}/${scannerMode}`] = saved;
      await s.app.close();
      s.service?.close();
    }
  }
  assert.deepEqual(kept, { "off/off": 0, "off/fixture": 0, "off/real": 0, "synthetic/off": 0, "synthetic/fixture": 0, "synthetic/real": 0, "real/off": 0, "real/fixture": 0, "real/real": 2 });
});

test("real mode end to end: the owner reads the public text, private addresses are dropped by the app, nobody else sees anything", async () => {
  // A dishonest scanner: it hands back every body, including addresses its own rule forbids. The app drops them anyway.
  const { app, user, scan, service } = await setup({ appMode: "real", scanner: scannerIn("real", { honest: false }) });
  const cfg = await json(await fetch(new URL("/api/config", app.base)));
  assert.deepEqual(cfg.responseCapture, { mode: "real", hosts: [], limits: { bodyKiB: 256, scanMiB: 2, bodies: 50, ttlHours: 24 } }, "real mode names no hosts");
  const a = await user("g-owner");
  const res = await scan(a);
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(body.responses.saved, 2);
  assert.equal(body.responses.skipped["host-not-allowed"], 3, "the private, odd-port and localhost scripts were refused by the app itself");
  const report = await json(await a.request(`/api/scans/${body.id}/responses`));
  assert.deepEqual(report.requests.filter((r) => r.reason === "host-not-allowed").map((r) => r.url).sort(), ["http://10.0.0.5/internal.js", "http://localhost/dev.js", "https://example.org:8080/odd.js"], "and each one is listed with its reason, for the viewer");
  assert.ok(!JSON.stringify(body).includes(SECRET), "no text in the live answer");
  const items = (await json(await a.request(`/api/scans/${body.id}/responses`))).items;
  assert.deepEqual(items.map((i) => i.url).sort(), ["https://cdn.example.com/lib.js", "https://example.org/site.css"]);
  const text = await a.request(`/api/scans/${body.id}/responses/${items.find((i) => i.url.includes("lib.js")).seq}`);
  assert.equal(text.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(text.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.ok((await text.text()).includes(SECRET), "exactly what was kept, as plain text");

  const other = await user("g-other");
  assert.equal((await other.request(`/api/scans/${body.id}/responses`)).status, 404, "another account: same as missing");
  assert.equal((await client(app.base).request(`/api/scans/${body.id}/responses`)).status, 401, "signed out");
  const share = await json(await a.request(`/api/scans/${body.id}/shares`, { method: "POST", body: {} }));
  const shared = JSON.stringify(await json(await client(app.base).request("/api/shared", { method: "POST", body: { id: share.id } })));
  assert.ok(!shared.includes(SECRET) && !shared.includes("textSha256") && !shared.includes("responses"), "a share carries no response text");
  const exported = JSON.stringify(await json(await a.request("/api/me/export")));
  assert.ok(!exported.includes(SECRET) && !exported.includes("textSha256"), "nor does the account export");

  // The owner can delete them; the scan stays.
  assert.equal((await a.request(`/api/scans/${body.id}/responses`, { method: "DELETE", body: {} })).status, 204);
  assert.deepEqual((await json(await a.request(`/api/scans/${body.id}/responses`))).items, []);
  assert.equal((await a.request(`/api/scans/${body.id}`)).status, 200);

  // A signed-out visitor, a private target and an odd port are refused before any allowance is used.
  assert.equal((await scan(client(app.base))).status, 400, "signed out");
  for (const url of ["http://127.0.0.1/", "http://localhost/", "https://example.org:8443/", "http://intranet/"]) {
    const r = await scan(a, { url });
    assert.equal(r.status, 400, url);
    assert.equal((await json(r)).code, "capture_host_not_allowed", url);
  }
  await app.close();
  service.close();
});
