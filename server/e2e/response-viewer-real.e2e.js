// Real mode (built, OFF everywhere) through the real web build, in a real Chromium: the opt-in, its wording, the Response
// tab and the refusals, as a person would see them. Nothing here contacts a real site: the scanner is a fake that hands
// back invented text, sign-in is a fake provider, and DNS is stubbed so validateUrl never leaves this process.
//
//   BROWSER_CHANNEL=chrome node e2e/response-viewer-real.e2e.js     (needs a web build: npm --prefix web run build)
// or inside the hardened scanner image, like response-viewer.e2e.js.
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { openDb } from "../src/db/db.js";
import { config as baseConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createProviders } from "../src/auth/providers.js";
import { createBodyService } from "../src/bodies/service.js";
import { startFakeProvider } from "../test/helpers/fakeProvider.js";
import { fakeScanner } from "../test/helpers/fakeScanner.js";

mock.method(dns, "lookup", async (name) => {
  if (name === "example.org") return [{ address: "93.184.215.14", family: 4 }];
  throw new Error("getaddrinfo ENOTFOUND");
});
syncBuiltinESMExports();

const SECRET = "FAKE-REAL-UI-SECRET-31";
const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push(true);
    console.log(JSON.stringify({ name, ok: true }));
  } catch (e) {
    results.push(false);
    console.log(JSON.stringify({ name, ok: false, detail: String(e.stack ?? e.message).split("\n").slice(0, 4).join(" | ").slice(0, 600) }));
  }
};

const lib = `// lib.js from a CDN (invented)\nwindow.lib = { key: "${SECRET}" };\n/* </script><script>window.pwned = 1</script> */\n`;
const entries = (target) => {
  const base = { method: "GET", error: null, blocked: false, headers: { accept: "*/*" } };
  return [
    { ...base, url: target.href, type: "document", status: 200, contentType: "text/html", size: 900 },
    { ...base, url: "https://cdn.example.com/lib.js", type: "script", status: 200, contentType: "application/javascript", size: 200 },
    { ...base, url: "http://10.0.0.5/internal.js", type: "script", status: 200, contentType: "application/javascript", size: 40 },
  ];
};
// A scanner that hands back a public script AND a private-address one: the app must drop the second whatever it is told.
const scanner = fakeScanner({
  entries,
  bodies: () => [lib, "internal;\n"].map((text, i) => ({ url: i ? "http://10.0.0.5/internal.js" : "https://cdn.example.com/lib.js", type: "script", mime: "application/javascript", bytes: Buffer.byteLength(text), text })),
  status: () => ({ state: "captured", reason: null, skipped: {}, requests: [] }),
});

const fake = await startFakeProvider();
const db = openDb(":memory:");
const server = createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const bodiesCfg = { requested: "real", mode: "real", fixtureHosts: new Set(), rejectedHosts: [], storeDir: mkdtempSync(join(tmpdir(), "rvr-store-")), keyDir: mkdtempSync(join(tmpdir(), "rvr-keys-")), globalMaxBytes: 64 * 1024 * 1024 };
const cfg = {
  ...baseConfig,
  trustedProxies: [],
  publicUrl: base,
  dailyUserScanLimit: 1000,
  bodies: bodiesCfg,
  google: { clientId: fake.clientId, clientSecret: fake.clientSecret, issuer: fake.issuer },
  github: { clientId: fake.clientId, clientSecret: fake.clientSecret, baseUrl: fake.issuer, apiUrl: fake.issuer },
};
const bodies = createBodyService({ config: cfg, db });
server.on("request", createApp({ db, config: cfg, providers: createProviders(cfg), scanner, bodies }));

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || undefined,
  chromiumSandbox: !process.env.BROWSER_CHANNEL,
  env: process.env.BROWSER_CHANNEL ? undefined : { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp/chromium-home", LANG: "C.UTF-8", TZ: "UTC" },
});
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const page = await context.newPage();
const dialogs = [];
page.on("dialog", (d) => (dialogs.push(d.message()), d.dismiss()));

await check("real mode is announced without any host list", async () => {
  const c = await (await fetch(`${base}/api/config`)).json();
  assert.equal(c.responseCapture.mode, "real");
  assert.deepEqual(c.responseCapture.hosts, []);
});

await check("a signed-out visitor is never offered the opt-in", async () => {
  await page.goto(base);
  await page.getByRole("textbox", { name: "Website address" }).fill("example.org");
  assert.equal(await page.getByTestId("capture-optin").count(), 0);
});

fake.who.sub = "e2e-real-owner";
fake.who.email = "e2e-real-owner@example.com";
await page.goto(base);
await page.getByRole("button", { name: "Account menu", exact: true }).click();
await page.getByRole("menuitem", { name: "Sign in" }).click();
await page.getByRole("link", { name: "Continue with Google" }).click();
await page.waitForURL(`${base}/?signin=ok`);
const welcome = page.getByRole("dialog");
await welcome.getByPlaceholder("your name, only you see it").waitFor();
for (let i = 0; i < 3; i++) await welcome.getByRole("button", { name: "next" }).click();
await welcome.getByRole("button", { name: /explore on my own/ }).click();
await welcome.waitFor({ state: "detached" });

await check("signed in: offered for a public address with the real-mode wording, unticked; never for local or odd-port addresses", async () => {
  await page.goto(base);
  const box = page.getByRole("textbox", { name: "Website address" });
  for (const local of ["localhost", "http://intranet/", "https://example.org:8080/"]) {
    await box.fill(local);
    assert.equal(await page.getByTestId("capture-optin").count(), 0, local);
  }
  await box.fill("example.org");
  const optIn = page.getByTestId("capture-optin");
  assert.equal(await optIn.getAttribute("data-mode"), "real");
  assert.equal(await page.getByLabel(/Keep copies of this page/).isChecked(), false, "unticked by default");
  const help = await optIn.innerText();
  assert.match(help, /Only you can see them/);
  assert.match(help, /deleted after 24 hours/);
  assert.match(help, /never in shared links/);
  assert.match(help, /can still contain keys, tokens or personal details/);
  assert.match(help, /Only turn this on for pages you are allowed to copy/);
  assert.doesNotMatch(help, /fixture/i);
  assert.doesNotMatch(help, /\u2014/, "no em dashes");
});

await check("ticked: the scan asks to keep, the public script is readable as text, the private-address one was dropped", async () => {
  await page.goto(base);
  await page.getByRole("textbox", { name: "Website address" }).fill("example.org");
  await page.getByLabel(/Keep copies of this page/).check();
  const posted = page.waitForRequest((r) => r.url().endsWith("/api/scan") && r.method() === "POST");
  await page.getByRole("button", { name: "Scan website" }).click();
  assert.equal(JSON.parse((await posted).postData()).captureBodies, true);
  await page.getByRole("tab", { name: /Requests/ }).waitFor();
  const notice = await page.getByTestId("capture-notice").first().innerText();
  assert.match(notice, /Kept 1 file/);
  assert.match(notice, /not a public address 1/, notice);
  await page.getByRole("tab", { name: /Requests/ }).click();
  await page.locator("tr", { hasText: "lib.js" }).first().getByRole("button").first().click();
  await page.getByRole("tab", { name: "Response" }).click();
  await page.locator(".cm-content").first().waitFor();
  const shown = await page.locator(".cm-content").first().innerText();
  assert.match(shown, /window\.lib/);
  assert.equal(await page.evaluate(() => window.pwned), undefined, "captured script text never runs");
  assert.deepEqual(dialogs, []);
});

await check("the private-address script says why in words, without mentioning fixtures", async () => {
  await page.locator("tr", { hasText: "internal.js" }).first().getByRole("button").first().click();
  await page.getByRole("tab", { name: "Response" }).click();
  const panel = page.locator("[data-state]").first();
  await panel.waitFor();
  const text = await panel.innerText();
  assert.match(text, /Only ordinary public web addresses/, text);
  assert.doesNotMatch(text, /fixture|test build/i, text);
});

await browser.close();
server.closeAllConnections();
await new Promise((r) => server.close(r));
bodies.close();
db.close();
await fake.close();
const failed = results.filter((r) => !r).length;
console.log(JSON.stringify({ summary: true, checks: results.length, failed }));
process.exit(failed ? 1 : 0);
