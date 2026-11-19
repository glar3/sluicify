// Hostile response text, in a real (sandboxed) Chromium, through the real app. Runs inside the hardened scanner image
// (scripts/isolation/run-capture-e2e.sh), where Chromium is the same build the scanner uses. Synthetic text and fake
// secrets only. Proves what the unit tests cannot: that a browser asked to open the owner's response URL shows it as
// plain text and executes nothing, and that other pages cannot pull it in as a script, a stylesheet or a frame.
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { openDb } from "../src/db/db.js";
import { config as baseConfig } from "../src/config.js";
import { createBodyService } from "../src/bodies/service.js";
import { parseFixtureHosts } from "../src/scanner/captureBoundary.js";
import { startFakeProvider } from "../test/helpers/fakeProvider.js";
import { fakeScanner } from "../test/helpers/fakeScanner.js";
import { client, signIn, startApp } from "../test/helpers/harness.js";

mock.method(dns, "lookup", async (name) => {
  if (name === "fx.test") return [{ address: "93.184.215.14", family: 4 }];
  throw new Error("getaddrinfo ENOTFOUND");
});
syncBuiltinESMExports();

const HOSTILE_JS = `/* </script><script>window.pwned = "script"</script> */\nwindow.pwned = "executed as javascript";\nvar x = "<img src=x onerror=window.pwned='img'>"; // FAKE-E2E-SECRET\n`;
const HOSTILE_CSS = `body { background: url("javascript:window.pwned='css'"); }\n/* <style>body{display:none}</style> */\n`;
const body = (text, over) => ({ url: "https://fx.test/a.js", type: "script", mime: "application/javascript", bytes: Buffer.byteLength(text), text, ...over });

const fake = await startFakeProvider();
const db = openDb(":memory:");
const bodiesCfg = { requested: "synthetic", mode: "synthetic", fixtureHosts: parseFixtureHosts("fx.test").hosts, rejectedHosts: [], storeDir: mkdtempSync(join(tmpdir(), "e2e-bs-")), keyDir: mkdtempSync(join(tmpdir(), "e2e-bk-")), globalMaxBytes: 64 * 1024 * 1024 };
const cfg = { ...baseConfig, trustedProxies: [], dailyUserScanLimit: 1000, bodies: bodiesCfg };
const service = createBodyService({ config: cfg, db });
const scanner = fakeScanner({ bodies: () => [body(HOSTILE_JS), body(HOSTILE_CSS, { url: "https://fx.test/s.css", type: "stylesheet", mime: "text/css" })] });
const app = await startApp({ fake, db, scanner, bodies: service, config: { dailyUserScanLimit: 1000, bodies: bodiesCfg } });

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(JSON.stringify({ name, ok: true }));
  } catch (e) {
    failed++;
    console.log(JSON.stringify({ name, ok: false, detail: String(e.message).slice(0, 400) }));
  }
};

const owner = client(app.base);
await signIn(owner, fake, "google", { sub: "e2e-owner" });
const stranger = client(app.base);
await signIn(stranger, fake, "google", { sub: "e2e-stranger" });
const scanned = await (await owner.request("/api/scan", { method: "POST", body: { url: "https://fx.test/page", captureBodies: true } })).json();
assert.equal(scanned.responses.saved, 2, JSON.stringify(scanned.responses));

const browser = await chromium.launch({ chromiumSandbox: true, env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp/chromium-home", LANG: "C.UTF-8", TZ: "UTC" } });
console.log(JSON.stringify({ info: true, chromium: browser.version() }));
const contextFor = async (who) => {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  // the session cookie is __Host- prefixed: Secure, Path=/, no Domain (Chromium accepts Secure cookies on loopback)
  for (const [name, value] of who.jar) await ctx.addCookies([{ name, value, domain: "127.0.0.1", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
  return ctx;
};
const view = async (ctx, seq) => {
  const page = await ctx.newPage();
  let injected = false;
  page.on("dialog", (d) => ((injected = true), d.dismiss().catch(() => {})));
  const res = await page.goto(`${app.base}/api/scans/${scanned.id}/responses/${seq}`);
  await page.waitForTimeout(500);
  const dom = await page.evaluate(() => ({ type: document.contentType, pwned: typeof window.pwned, scripts: document.scripts.length, images: document.images.length, frames: window.length, styles: document.styleSheets.length, text: document.body?.innerText ?? "" }));
  const headers = res.headers();
  await page.close();
  return { status: res.status(), headers, dom, injected };
};

const ownerCtx = await contextFor(owner);
for (const [seq, text, name] of [[0, HOSTILE_JS, "the hostile script"], [1, HOSTILE_CSS, "the hostile stylesheet"]]) {
  await check(`${name} opens as plain text in a real browser and executes nothing`, async () => {
    const r = await view(ownerCtx, seq);
    assert.equal(r.status, 200);
    assert.equal(r.dom.type, "text/plain", "the browser treats it as plain text, not as the script or style it claims to be");
    assert.equal(r.dom.pwned, "undefined", "nothing ran");
    assert.equal(r.injected, false, "no dialog");
    assert.deepEqual([r.dom.scripts, r.dom.images, r.dom.frames, r.dom.styles], [0, 0, 0, 0], "no element, script, image, frame or stylesheet came out of it");
    assert.equal(r.dom.text.trimEnd(), text.trimEnd(), "what is shown is exactly the text");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    assert.equal(r.headers["content-security-policy"], "default-src 'none'; sandbox");
    assert.equal(r.headers["cache-control"], "no-store");
  });
}

await check("another page cannot pull the text in as a script, a stylesheet or a frame", async () => {
  const page = await ownerCtx.newPage();
  const url = `${app.base}/api/scans/${scanned.id}/responses`;
  await page.setContent(`<!doctype html><script src="${url}/0" onerror="window.scriptBlocked=1"></script><link rel=stylesheet href="${url}/1" onerror="window.styleBlocked=1"><iframe src="${url}/0"></iframe><p id=p>host</p>`);
  await page.waitForTimeout(1000);
  const seen = await page.evaluate(() => ({ pwned: typeof window.pwned, scriptBlocked: window.scriptBlocked, display: getComputedStyle(document.body).display, bg: getComputedStyle(document.body).backgroundImage }));
  assert.equal(seen.pwned, "undefined", "the script did not run");
  assert.equal(seen.scriptBlocked, 1, "the browser refused it as a script");
  assert.notEqual(seen.display, "none");
  assert.equal(seen.bg, "none", "the stylesheet's rules were not applied");
  await page.close();
});

await check("another signed-in account in a real browser sees a plain 404, and a signed-out browser a 401", async () => {
  const other = await contextFor(stranger);
  assert.equal((await view(other, 0)).status, 404);
  const bare = await browser.newContext();
  const page = await bare.newPage();
  const res = await page.goto(`${app.base}/api/scans/${scanned.id}/responses/0`);
  assert.equal(res.status(), 401);
  assert.ok(!(await page.content()).includes("FAKE-E2E-SECRET"));
});

await browser.close();
await app.close();
service.close();
console.log(JSON.stringify({ summary: true, failed }));
process.exit(failed ? 1 : 0);
