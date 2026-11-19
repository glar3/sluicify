// The response-capture workflow, end to end through the real web build, in a real Chromium. Synthetic fixtures, fake
// secrets, a fake sign-in provider and a fake scanner (no real site, no network). It drives the UI the way a person would:
// opt-in, scan, inspector, Response tab, masking, search, keyboard, expand, phone, themes, expiry, deletion, restart.
//
// Meant to run INSIDE the hardened scanner image (scripts/isolation/run-capture-e2e.sh), where Chromium is the version the
// scanner is validated against, or on a machine with Chrome:  BROWSER_CHANNEL=chrome node e2e/response-viewer.e2e.js
// (needs a web build: npm --prefix web run build).
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { openDb } from "../src/db/db.js";
import { config as baseConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createProviders } from "../src/auth/providers.js";
import { createBodyService } from "../src/bodies/service.js";
import { parseFixtureHosts } from "../src/scanner/captureBoundary.js";
import { startFakeProvider } from "../test/helpers/fakeProvider.js";
import { fakeScanner } from "../test/helpers/fakeScanner.js";
import { HOST, SECRETS, appJs, fixtureBodies, fixtureEntries, fixtureStatus, styleCss } from "../test/helpers/captureFixtures.js";

mock.method(dns, "lookup", async (name) => {
  if (name === HOST || name === "other.test" || name === "example.org") return [{ address: "93.184.215.14", family: 4 }];
  throw new Error("getaddrinfo ENOTFOUND");
});
syncBuiltinESMExports();

const DAY = 24 * 60 * 60 * 1000;
const shots = process.env.E2E_SHOTS; // optional folder for screenshots (for looking at the design by eye)
const shot = (p, name) => (shots ? p.screenshot({ path: join(shots, `${name}.png`) }) : null);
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

const fake = await startFakeProvider();
const storeDir = mkdtempSync(join(tmpdir(), "rv-store-"));
const keyDir = mkdtempSync(join(tmpdir(), "rv-keys-"));
const dbFile = join(mkdtempSync(join(tmpdir(), "rv-db-")), "sluicify.db");
const clock = { now: Date.now() };
const live = { version: "A", mode: "captured" }; // what the "page" serves right now, and what the scanner reports
const scanner = fakeScanner({
  entries: fixtureEntries,
  bodies: () => fixtureBodies(live.version),
  status: () => (live.mode === "disabled" ? { state: "disabled", reason: "chromium-version-not-validated", skipped: {}, requests: [] } : fixtureStatus()),
});

async function serve({ withBodies = true } = {}) {
  const db = openDb(dbFile);
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const bodiesCfg = { requested: "synthetic", mode: "synthetic", fixtureHosts: parseFixtureHosts(HOST).hosts, rejectedHosts: [], storeDir, keyDir, globalMaxBytes: 64 * 1024 * 1024 };
  const cfg = {
    ...baseConfig,
    trustedProxies: [],
    publicUrl: base,
    dailyUserScanLimit: 1000,
    bodies: withBodies ? bodiesCfg : baseConfig.bodies,
    google: { clientId: fake.clientId, clientSecret: fake.clientSecret, issuer: fake.issuer },
    github: { clientId: fake.clientId, clientSecret: fake.clientSecret, baseUrl: fake.issuer, apiUrl: fake.issuer },
  };
  const bodies = withBodies ? createBodyService({ config: cfg, db, now: () => clock.now }) : undefined;
  server.on("request", createApp({ db, config: cfg, providers: createProviders(cfg), now: () => clock.now, scanner, bodies }));
  return {
    base,
    bodies,
    db,
    close: () =>
      new Promise((r) => {
        server.close(r);
        server.closeAllConnections();
        bodies?.close();
        db.close();
      }),
  };
}

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || undefined,
  chromiumSandbox: !process.env.BROWSER_CHANNEL,
  env: process.env.BROWSER_CHANNEL ? undefined : { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp/chromium-home", LANG: "C.UTF-8", TZ: "UTC" },
});
console.log(JSON.stringify({ info: true, chromium: browser.version() }));

let app = await serve();
const owner = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ["clipboard-read", "clipboard-write"] });
let page = await owner.newPage();

async function signIn(p, who = "e2e-owner") {
  fake.who.sub = who;
  fake.who.email = `${who}@example.com`;
  await p.goto(app.base);
  await p.getByRole("button", { name: "Account menu", exact: true }).click();
  await p.getByRole("menuitem", { name: "Sign in" }).click();
  await p.getByRole("link", { name: "Continue with Google" }).click();
  await p.waitForURL(`${app.base}/?signin=ok`);
  const welcome = p.getByRole("dialog");
  await welcome.getByPlaceholder("your name, only you see it").waitFor();
  await welcome.getByRole("button", { name: "next" }).click();
  await welcome.getByRole("button", { name: "next" }).click();
  await welcome.getByRole("button", { name: "next" }).click();
  await welcome.getByRole("button", { name: /explore on my own/ }).click();
  await welcome.waitFor({ state: "detached" });
}
const scanUi = async (p, address, { tick = false } = {}) => {
  await p.goto(app.base);
  const box = p.getByRole("textbox", { name: "Website address" });
  await box.fill(address);
  if (tick) await p.getByLabel(/Keep this scan/).check();
  const posted = p.waitForRequest((r) => r.url().endsWith("/api/scan") && r.method() === "POST");
  await p.getByRole("button", { name: "Scan website" }).click();
  const request = await posted;
  await p.getByRole("tab", { name: /Requests/ }).waitFor();
  return JSON.parse(request.postData());
};
const openRequest = async (p, name) => {
  await p.getByRole("tab", { name: /Requests/ }).click();
  await p.locator("tr", { hasText: name }).first().getByRole("button").first().click();
};
const readerText = (p) => p.locator(".cm-content").first().innerText();

// ---- the facility is off unless the server says it exists ---------------------------------------------------------
await check("with the facility off the server announces nothing and the UI offers nothing", async () => {
  const off = await serve({ withBodies: false });
  const cfg = await (await fetch(`${off.base}/api/config`)).json();
  assert.equal("responseCapture" in cfg, false);
  await off.close();
  const cfgOn = await (await fetch(`${app.base}/api/config`)).json();
  assert.deepEqual(cfgOn.responseCapture.hosts, [HOST]);
});

await signIn(page);

await check("the opt-in appears only for a fixture address, and starts unticked", async () => {
  await page.goto(app.base);
  const box = page.getByRole("textbox", { name: "Website address" });
  await box.fill("example.org");
  assert.equal(await page.getByLabel(/Keep this scan/).count(), 0, "a real address gets no option");
  await box.fill("other.test");
  assert.equal(await page.getByLabel(/Keep this scan/).count(), 0, "a .test name that is not announced gets none either");
  await box.fill("fx.test");
  const optIn = page.getByLabel(/Keep this scan/);
  assert.equal(await optIn.isChecked(), false, "unticked by default");
  const help = await page.getByTestId("capture-optin").innerText();
  assert.match(help, /Test fixtures only/);
  assert.match(help, /deleted after 24 hours/);
  assert.match(help, /Masking is best effort: a saved file can still hold secrets/);
});

let scanId;
await check("scanning without the opt-in sends no capture request and keeps nothing", async () => {
  const sent = await scanUi(page, "fx.test");
  assert.equal("captureBodies" in sent, false, JSON.stringify(sent));
  assert.equal(await page.getByTestId("capture-notice").count(), 0);
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.getByText("Responses were not kept for this scan").waitFor();
  assert.equal(await page.locator(".cm-content").count(), 0);
});

await check("a server that is asked directly still refuses real addresses, other .test names and signed-out visitors (the toggle is not the guard)", async () => {
  const status = (url, extra = {}) =>
    page.evaluate(async ({ url, extra }) => (await fetch("/api/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, captureBodies: true, ...extra }) })).status, { url, extra });
  const before = scanner.calls;
  assert.equal(await status("https://example.org/"), 400);
  assert.equal(await status("https://other.test/"), 400);
  assert.equal(await status("https://93.184.215.14/"), 400);
  const anon = await (await fetch(`${app.base}/api/scan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://fx.test/", captureBodies: true }) })).status;
  assert.equal(anon, 400);
  assert.equal(scanner.calls, before, "none of those started a scan");
});

await check("with the opt-in ticked the scan asks for capture, and says what it kept and what it skipped", async () => {
  const sent = await scanUi(page, "fx.test", { tick: true });
  assert.equal(sent.captureBodies, true);
  const notice = page.getByTestId("capture-notice");
  await notice.waitFor();
  const text = await notice.innerText();
  assert.match(text, /Kept 2 files/);
  assert.match(text, /deleted in 24 hours/);
  assert.match(text, /set a cookie 1/);
  assert.ok(!text.includes(SECRETS.aws), "the notice never carries response text");
  scanId = new URL(page.url()).searchParams.get("scan");
  assert.match(scanId, /^[A-Za-z0-9_-]{22}$/);
});

let afterScan;
await check("the Response tab shows the captured text read-only, with line numbers, highlighting and masking on", async () => {
  afterScan = { calls: scanner.calls, requests: [] };
  page.on("request", (r) => afterScan.requests.push(`${r.method()} ${new URL(r.url()).pathname}`));
  await openRequest(page, "app.js");
  const tab = page.getByRole("tab", { name: "Response" });
  assert.equal(await tab.getAttribute("aria-selected"), "false");
  await tab.click();
  assert.equal(await tab.getAttribute("aria-selected"), "true");
  await page.locator(".cm-content").first().waitFor();
  const text = await readerText(page);
  assert.match(text, /app\.js, version A/);
  assert.ok(!text.includes(SECRETS.aws) && !text.includes(SECRETS.email) && !text.includes(SECRETS.apiKey) && !text.includes(SECRETS.jwt), "masked by default");
  assert.match(text, /\[masked: AWS access key\]/);
  assert.match(text, /\[masked: email address\]/);
  assert.match(text, /\[masked: JWT\]/);
  assert.match(text, /\[masked: secret value\]/);
  const gutter = await page.locator(".cm-lineNumbers .cm-gutterElement").allInnerTexts();
  assert.ok(gutter.length >= 8 && gutter.includes("1") && gutter.includes("5"), `line numbers (the reader only draws the visible lines): ${JSON.stringify(gutter.slice(0, 12))}`);
  assert.ok((await page.locator(".cm-content .tok-keyword, .cm-content [class*='ͼ']").count()) > 0, "syntax highlighting classes present");
  await shot(page, "desktop-response-dark");
  assert.equal(await page.getByTestId("mask-note").isVisible(), true);
  assert.match(await page.getByTestId("mask-note").innerText(), /best effort and can miss secrets/);
  const ro = await page.locator(".cm-content").first().getAttribute("aria-readonly");
  assert.equal(ro, "true");
  assert.match(await page.locator(".cm-content").first().getAttribute("aria-label"), /captured response text, read only/);
  assert.match(await page.getByText(/decoded text as the scanner/).first().innerText(), /not the bytes on the wire/);
});

await check("hostile text in the response stays text: nothing runs, no element is created from it", async () => {
  const seen = await page.evaluate(() => ({
    pwned: typeof window.pwned,
    inside: document.querySelectorAll(".cm-content script, .cm-content img, .cm-content style, .cm-content iframe").length,
    html: document.querySelector(".cm-content").innerHTML.includes("<script"),
    broken: document.querySelectorAll("img[src='x']").length,
  }));
  assert.deepEqual(seen, { pwned: "undefined", inside: 0, html: false, broken: 0 });
  await page.getByRole("button", { name: "Show original" }).click();
  const shown = await readerText(page);
  assert.ok(shown.includes("</script><script>window.pwned"), "the markup is shown as characters");
  assert.equal(await page.evaluate(() => typeof window.pwned), "undefined");
  await page.getByRole("button", { name: "Mask again" }).click();
});

await check("copy returns exactly what is shown: masked by default, original only after asking, and the label says which", async () => {
  await page.getByRole("button", { name: "Copy masked" }).click();
  const masked = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(masked.includes("[masked: AWS access key]") && !masked.includes(SECRETS.aws) && !masked.includes(SECRETS.jwt));
  assert.match(await page.getByRole("status").filter({ hasText: /Copied/ }).innerText(), /Copied the masked text/);
  await page.getByRole("button", { name: "Show original" }).click();
  assert.equal(await page.getByTestId("original-note").isVisible(), true);
  assert.match(await page.getByTestId("original-note").innerText(), /can contain secrets/);
  await page.getByRole("button", { name: "Copy original" }).click();
  const original = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(original.replace(/\r\n/g, "\n"), appJs("A"), "the original is the saved text exactly (the clipboard may use CRLF on Windows)");
  assert.match(await page.getByRole("status").filter({ hasText: /Copied/ }).innerText(), /Copied the original text\. It may contain secrets/);
  await page.getByRole("button", { name: "Mask again" }).click();
  await page.getByRole("button", { name: "Copy masked" }).click();
  assert.ok(!(await page.evaluate(() => navigator.clipboard.readText())).includes(SECRETS.aws), "masking again goes back to masked copies");
});

await check("search and wrap work from the keyboard; line wrapping toggles", async () => {
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("/");
  const panel = page.locator(".cm-search");
  await panel.waitFor();
  const active = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200));
  assert.match(active, /name="search"/, `the panel's search box has focus (active: ${active})`);
  await page.keyboard.type("version");
  await page.waitForFunction(() => document.querySelectorAll(".cm-searchMatch").length >= 2, null, { timeout: 5000 }).catch(async () => {
    throw new Error(`no search matches; panel: ${await page.locator(".cm-search").innerHTML()}`);
  });
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Search" }).click();
  await panel.waitFor();
  await page.keyboard.press("Escape");
  const wrapBtn = page.getByRole("button", { name: /^Wrap/ });
  assert.equal(await wrapBtn.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".cm-lineWrapping").count(), 1);
  await wrapBtn.click();
  assert.equal(await wrapBtn.getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator(".cm-lineWrapping").count(), 0);
  await wrapBtn.click();
});

await check("the tabs are a real tablist with arrow keys, and focus order reaches the reader's tools", async () => {
  const details = page.getByRole("tab", { name: "Details" });
  await details.click();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getByRole("tab", { name: "Response" }).getAttribute("aria-selected"), "true");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("role")), "tab");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await details.getAttribute("aria-selected"), "true");
  await page.keyboard.press("ArrowRight");
  await page.locator(".cm-content").first().waitFor();
  await page.keyboard.press("Tab");
  const reached = await page.evaluate(() => document.activeElement?.textContent ?? "");
  assert.match(reached, /Search/, `Tab from the Response tab lands on the first tool (got "${reached.slice(0, 30)}")`);
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  assert.notEqual(ring, "none", "a visible focus ring");
  assert.equal(await page.getByRole("toolbar", { name: "Reader tools" }).count(), 1);
});

await check("the expanded panel is a dialog with its own reader, Esc closes it and focus returns to Expand", async () => {
  await page.getByRole("button", { name: "Expand" }).click();
  const dialog = page.getByRole("dialog", { name: /saved response/ });
  await dialog.waitFor();
  assert.equal(await dialog.locator(".cm-content").count(), 1);
  const small = await page.locator("[data-testid=reader-inline]").boundingBox();
  const big = await page.locator("[data-testid=reader-expanded]").boundingBox();
  assert.ok(big.height > small.height * 1.5, `the expanded reader (${Math.round(big.height)}px) is much taller than the inline one (${Math.round(small.height)}px)`);
  assert.match(await dialog.innerText(), /Read-only\. Saved text, never fetched again\./);
  await shot(page, "desktop-expanded");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ""), /Expand/);
});

await check("a skipped request says why in words, an image says only scripts and styles are kept, and the stylesheet opens", async () => {
  await openRequest(page, "cookie.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.getByText("The response set a cookie, so it was not kept.").waitFor();
  assert.equal(await page.locator(".cm-content").count(), 0);
  console.log(JSON.stringify({ debug: "rows", rows: (await page.locator("tr").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").slice(0, 60)) }));
  await openRequest(page, "logo.png");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.getByText("Only scripts and stylesheets can be kept in this test build.").waitFor();
  await openRequest(page, "style.css");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.locator(".cm-content").first().waitFor();
  assert.match(await readerText(page), /style\.css, version A/);
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).display), "block", "the stylesheet's text did not apply itself to the page");
});

await check("version A stays version A: the page changing later changes nothing, and viewing never scans or fetches", async () => {
  live.version = "B"; // the "page" now serves B
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.locator(".cm-content").first().waitFor();
  const text = await readerText(page);
  assert.match(text, /version A/);
  assert.ok(!/version B/.test(text));
  await page.reload();
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.locator(".cm-content").first().waitFor();
  assert.match(await readerText(page), /version A/, "also after a reload, from the saved copy");
  assert.equal(scanner.calls, afterScan.calls, "no scan was made by looking");
  const bad = afterScan.requests.filter((r) => !/^GET \/(assets\/|api\/(me|config|scans(\/[A-Za-z0-9_-]{22}(\/responses(\/\d+)?)?)?|library|scan-groups)$|$|\?)/.test(r) && !r.startsWith("GET /?") && !/^GET \/(favicon|assets)/.test(r));
  assert.deepEqual(bad.filter((r) => r.startsWith("POST")), [], `no POST while viewing: ${JSON.stringify(bad)}`);
  assert.equal(afterScan.requests.some((r) => r.includes("fx.test")), false);
});

await check("the key ring being lost fails closed: bodies are unavailable, scans still work as metadata-only scans", async () => {
  const keep = JSON.parse(await (await fetch(`${app.base}/api/config`)).text());
  assert.ok(keep.responseCapture);
  app.bodies.ring.close();
  writeFileSync(join(keyDir, "ring.json"), "{ damaged");
  app.bodies.ring.reload();
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Details" }).click();
  await page.getByRole("tab", { name: "Response" }).click();
  await page.reload();
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.getByText(/keys that protect saved responses are not available/).waitFor();
  assert.equal(await page.locator(".cm-content").count(), 0);
  const sent = await scanUi(page, "fx.test", { tick: true });
  assert.equal(sent.captureBodies, true);
  await page.getByTestId("capture-notice").waitFor();
  assert.match(await page.getByTestId("capture-notice").innerText(), /keys that protect saved responses are not available/);
  assert.match(page.url(), /scan=/, "the scan itself was still saved");
  // a fresh key ring for the rest of the run (new bodies only; the old ones are gone for good)
  writeFileSync(join(keyDir, "ring.json"), "");
  await import("node:fs").then((fs) => fs.rmSync(join(keyDir, "ring.json")));
  assert.equal(app.bodies.ring.reload().ok, true);
});

await check("a scanner that refuses (an unvalidated Chromium) is explained and nothing is kept", async () => {
  live.mode = "disabled";
  await scanUi(page, "fx.test", { tick: true });
  const text = await page.getByTestId("capture-notice").innerText();
  assert.match(text, /Capture is switched off on this browser version/);
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.getByText(/Nothing was kept for this scan/).waitFor();
  live.mode = "captured";
});

let keptId;
await check("the owner can delete saved responses (two clicks, the scan stays), and the tab says so", async () => {
  live.version = "A";
  await scanUi(page, "fx.test", { tick: true });
  keptId = new URL(page.url()).searchParams.get("scan");
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.locator(".cm-content").first().waitFor();
  await page.getByRole("button", { name: "Delete saved responses" }).click();
  await page.getByRole("group", { name: "Confirm deleting saved responses" }).waitFor();
  await page.getByRole("group", { name: "Confirm deleting saved responses" }).getByRole("button", { name: "Delete saved responses" }).click();
  await page.getByText("The saved responses for this scan were deleted").waitFor();
  assert.equal(await page.locator(".cm-content").count(), 0);
  assert.equal((await fetch(`${app.base}/api/scans/${keptId}`, { headers: { cookie: (await owner.cookies()).map((c) => `${c.name}=${c.value}`).join("; ") } })).status, 200, "the scan itself stays");
});

await check("a server restart on the same files keeps the saved text, and it still expires on time", async () => {
  live.version = "A";
  await scanUi(page, "fx.test", { tick: true });
  const id = new URL(page.url()).searchParams.get("scan");
  await page.close();
  await app.close();
  app = await serve();
  page = await owner.newPage();
  await page.goto(`${app.base}/?scan=${id}`);
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.locator(".cm-content").first().waitFor();
  assert.match(await readerText(page), /version A/);
  clock.now += DAY + 1000;
  await page.reload();
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.getByText(/have expired/).waitFor();
  assert.equal(await page.locator(".cm-content").count(), 0);
  assert.match(await page.getByText(/have expired/).innerText(), /nothing was fetched again/);
  assert.equal((await page.evaluate(async (i) => (await fetch(`/api/scans/${i}`)).status, id)), 200, "the scan outlives its saved responses");
  clock.now = Date.now();
});

await check("on a phone the reader is a full-screen dialog, with no sideways scroll, big targets and focus returned", async () => {
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await owner.storageState(), permissions: ["clipboard-read", "clipboard-write"] });
  const p = await phoneCtx.newPage();
  live.version = "A";
  await p.goto(app.base);
  const box = p.getByRole("textbox", { name: "Website address" });
  await box.fill("fx.test");
  await p.getByLabel(/Keep this scan/).check();
  await p.getByRole("button", { name: "Scan website" }).click();
  await p.getByRole("tab", { name: /Requests/ }).waitFor();
  await p.getByRole("tab", { name: /Requests/ }).click();
  await p.locator("tr", { hasText: "app.js" }).first().getByRole("button").first().click();
  const sheet = p.getByRole("dialog");
  await sheet.getByRole("tab", { name: "Response" }).click();
  assert.equal(await p.locator(".cm-content").count(), 0, "no cramped inline editor on a phone");
  const open = sheet.getByRole("button", { name: "Read response" });
  assert.ok((await open.boundingBox()).height >= 43, "a 44px touch target");
  await open.click();
  const reader = p.getByRole("dialog", { name: /saved response/ });
  await reader.waitFor();
  const r = await reader.boundingBox();
  assert.deepEqual([Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], [0, 0, 390, 844], "full screen");
  await p.locator(".cm-content").first().waitFor();
  await shot(p, "phone-reader");
  assert.match(await readerText(p), /app\.js, version A/);
  for (const name of ["Search", "Wrap", "Show original", "Copy masked"]) {
    const b = reader.getByRole("button", { name: new RegExp(name) });
    assert.ok((await b.boundingBox()).height >= 43, `${name} is a 44px touch target`);
  }
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  assert.equal(await reader.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await reader.getByRole("button", { name: "Close reader" }).click();
  await reader.waitFor({ state: "detached" });
  assert.match(await p.evaluate(() => document.activeElement?.textContent ?? ""), /Read response/, "focus returns to the button that opened it");
  await phoneCtx.close();
});

await check("the reader is a dark inset in both themes, and the page chrome follows the theme", async () => {
  await page.goto(`${app.base}/?scan=${keptId}`);
  await scanUi(page, "fx.test", { tick: true });
  await openRequest(page, "app.js");
  await page.getByRole("tab", { name: "Response" }).click();
  await page.locator(".cm-content").first().waitFor();
  const dark = async () => page.evaluate(() => getComputedStyle(document.querySelector(".code-inset")).backgroundColor);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    assert.equal(await dark(), "rgb(16, 20, 25)", `reader background in ${theme}`);
    await page.waitForTimeout(400); // let colour transitions finish before looking
    await shot(page, `desktop-response-${theme}`);
    const text = await page.evaluate(() => getComputedStyle(document.querySelector(".cm-content")).color);
    assert.match(text, /^rgb\(24\d, 24\d, 24\d\)$/, `reader text colour in ${theme}: ${text}`);
  }
});

await check("every interactive piece of the reader has an accessible name", async () => {
  const unnamed = await page.evaluate(() => {
    const roots = [document.querySelector("[role=tabpanel]#req-panel-response") ?? document, document.querySelector("[role=toolbar]")];
    const bad = [];
    for (const root of roots) {
      if (!root) continue;
      for (const el of root.querySelectorAll("button, [role=tab], input, [role=textbox]")) {
        const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").trim();
        const labelled = el.id && document.querySelector(`label[for="${el.id}"]`);
        if (!name && !labelled && !el.closest("label")) bad.push(el.outerHTML.slice(0, 80));
      }
    }
    return bad;
  });
  assert.deepEqual(unnamed, []);
});

await browser.close();
await app.close();
const failed = results.filter((r) => !r).length;
console.log(JSON.stringify({ summary: true, checks: results.length, failed }));
process.exit(failed ? 1 : 0);
