// End to end in a real browser: sign in → scan → refresh → reopen → share →
// open the link in a fresh browser → revoke → sign out. Uses the real web build
// and server, a LOCAL FAKE sign-in provider and a fake scanner (no real
// Google/GitHub, no real site), so it runs anywhere and never fakes a pass
// against the real providers.
//
//   npm --prefix web run build && npm --prefix server run test:e2e
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { openDb } from "../src/db/db.js";
import { config } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createProviders } from "../src/auth/providers.js";
import { startFakeProvider } from "../test/helpers/fakeProvider.js";
import { fakeScanner } from "../test/helpers/fakeScanner.js";

const step = (name) => console.log(`- ${name}`);
const fake = await startFakeProvider();
const scanner = fakeScanner({ delayMs: 300 });
const file = join(mkdtempSync(join(tmpdir(), "sluicify-e2e-")), "sluicify.db");

async function serve(db) {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://localhost:${server.address().port}`;
  const cfg = {
    ...config,
    publicUrl: base,
    dailyUserScanLimit: 100,
    google: { clientId: fake.clientId, clientSecret: fake.clientSecret, issuer: fake.issuer },
    github: { clientId: fake.clientId, clientSecret: fake.clientSecret, baseUrl: fake.issuer, apiUrl: fake.issuer },
  };
  server.on("request", createApp({ db, config: cfg, providers: createProviders(cfg), scanner }));
  // closeAllConnections: a keep-alive socket left by Chrome would otherwise hold close() open forever.
  return {
    base,
    close: () =>
      new Promise((r) => {
        server.close(r);
        server.closeAllConnections();
      }),
  };
}

let db = openDb(file);
let app = await serve(db);
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
const shots = process.env.E2E_SHOTS; // optional folder for screenshots

try {
  const owner = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  let page = await owner.newPage();
  const scanCalls = () => scanner.calls;

  // The server's CSP only allows our own scripts: an inline script (like the old theme
  // snippet) is blocked in production but works under Vite, so watch for violations.
  const cspErrors = [];
  page.on("console", (m) => /content security policy/i.test(m.text()) && cspErrors.push(m.text()));

  step("sign in with Google (fake provider)");
  fake.who.sub = "e2e-user";
  fake.who.email = "e2e@example.com";
  await page.goto(app.base);
  assert.deepEqual(cspErrors, [], "no Content Security Policy violations on first load");
  assert.ok(await page.evaluate(() => document.documentElement.dataset.theme), "the theme is set at load");
  await page.getByRole("button", { name: "Account menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Continue with Google" }).click();
  await page.waitForURL(`${app.base}/?signin=ok`);

  step("first sign-in opens the welcome; set a name, then explore alone");
  const welcome = page.getByRole("dialog");
  await welcome.getByPlaceholder("your name, only you see it").waitFor();
  if (shots) await page.screenshot({ path: join(shots, "welcome.png") });
  await welcome.getByPlaceholder("your name, only you see it").fill("E2E Person");
  await welcome.getByRole("button", { name: "next" }).click();
  await welcome.getByRole("button", { name: "next" }).click(); // every question is optional
  await welcome.getByRole("button", { name: "next" }).click();
  await welcome.getByRole("button", { name: /explore on my own/ }).click();
  await welcome.waitFor({ state: "detached" });
  // The header shows the chosen name, never the email.
  await page.getByRole("button", { name: "E2E Person" }).waitFor();
  assert.equal(await page.getByText("e2e@example.com").count(), 0);

  step("scan a page; it is saved to the account");
  await page.getByRole("textbox", { name: "Website address" }).fill("https://93.184.215.14/page");
  await page.getByRole("button", { name: "Scan website" }).click();
  await page.getByText(/captured just now · /).waitFor();
  assert.match(page.url(), /\/\?scan=[A-Za-z0-9_-]{22}$/);
  assert.equal(scanCalls(), 1);
  await page.getByText(/fresh/).first().waitFor();

  step("refresh: same result, no scan");
  await page.reload();
  await page.getByText(/captured just now · /).waitFor();
  assert.equal(scanCalls(), 1);

  step("Scan again within the hour reuses it");
  await page.getByRole("textbox", { name: "Website address" }).fill("https://93.184.215.14/page");
  await page.getByRole("textbox", { name: "Website address" }).press("Enter");
  await page.getByText(/reused/).waitFor();
  assert.equal(scanCalls(), 1);

  step("restart the server on the same database: still signed in, scan still there, no scan");
  // Close the tab before stopping the server and open a fresh one after (same
  // browser context, so the session cookie stays). Reusing the tab across the
  // restart sometimes crashed Chrome's renderer during the next navigation,
  // before any page script ran (seen on about:blank, no console errors).
  await page.close();
  await app.close();
  db.close();
  db = openDb(file);
  app = await serve(db);
  page = await owner.newPage();
  // Cookies are per host, not per port, so the session carries over to the new port.
  await page.goto(`${app.base}/history`);
  await page.getByRole("link", { name: "Open report" }).first().click();
  await page.getByText(/captured .* · (fresh|stale|reused)/).first().waitFor();
  assert.equal(scanCalls(), 1, "reopening from history never scans");

  step("share: simple dialog, warning, create once, link ready, copy");
  await page.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Share report").first().waitFor();
  await dialog.getByText("Anyone with the link can view this report. Saved copies cannot be recalled.").waitFor();
  assert.equal(await dialog.getByText("What the link shows").count(), 0, "no preview step");
  assert.ok(!(await dialog.textContent()).includes("SECRET"), "the dialog shows no secrets");
  if (shots) await page.screenshot({ path: join(shots, "share-dialog.png") });
  await dialog.getByLabel("Link name (optional)").fill("Board pack");
  await dialog.getByRole("button", { name: "Create link" }).click();
  await dialog.getByRole("heading", { name: "Link ready." }).waitFor();
  const link = await dialog.getByRole("textbox", { name: "Share link" }).inputValue();
  assert.match(link, new RegExp(`^${app.base}/s#[A-Za-z0-9_-]{22}$`));
  assert.equal(await dialog.getByRole("link", { name: "Manage this link" }).getAttribute("href"), `/shares?link=${link.split("#")[1]}`);
  await dialog.getByRole("button", { name: "Done" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual((await page.evaluate(async () => (await (await fetch("/api/shares")).json()).map((x) => x.name))), ["Board pack"], "the private name was saved with the link");
  await page.getByRole("button", { name: "Share" }).click();
  assert.equal(await dialog.getByLabel("Link name (optional)").inputValue(), "", "the next link does not inherit the previous name");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  step("open the link in a fresh browser: no sign-in, no scan, previews wait for a click");
  const viewer = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const vpage = await viewer.newPage();
  const mediaRequests = [];
  vpage.on("request", (r) => /cdn\.example/.test(r.url()) && mediaRequests.push(r.url()));
  await vpage.goto(link);
  await vpage.getByText(/Scanned .* · link ends/).waitFor();
  await vpage.getByText(/link ends in [67] days/).waitFor();
  await vpage.getByText("Shared report").first().waitFor();
  if (shots) {
    const desk = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    await desk.goto(link);
    await desk.getByText("Shared report").first().waitFor();
    await desk.screenshot({ path: join(shots, "shared-desktop.png") });
    await desk.close();
  }
  assert.equal(scanCalls(), 1);
  assert.equal(mediaRequests.length, 0, "no third-party media before the click");
  const body = await vpage.textContent("body");
  for (const leak of ["SECRET", "token=", "sid"]) assert.ok(!body.includes(leak), leak);
  const width = await vpage.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 390, `no sideways scroll on a phone (${width}px)`);
  if (shots) await vpage.screenshot({ path: join(shots, "shared-phone.png"), fullPage: true });
  await vpage.getByRole("tab", { name: /^Media/ }).click();
  await vpage.getByRole("button", { name: "load previews" }).click();
  await vpage.waitForTimeout(500);
  assert.ok(mediaRequests.length > 0, "previews load after the click");

  step("revoke: the open link stops working at once");
  await page.goto(`${app.base}/shares`);
  await page.getByRole("button", { name: /^More actions for/ }).click();
  await page.getByRole("menuitem", { name: "Stop sharing now" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Stop sharing" }).click();
  await page.getByText("Stopped", { exact: true }).waitFor();
  await vpage.reload();
  await vpage.getByText("this link was turned off").waitFor();

  step("my scans: private name, group, search, then a link's settings change without changing its address");
  await page.goto(`${app.base}/history`);
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Rename scan" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Basketball event");
  await page.getByRole("dialog").getByRole("button", { name: "Save name" }).click();
  await page.getByRole("heading", { name: "Basketball event" }).waitFor();
  await page.getByRole("button", { name: "New group" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Group name" }).fill("Sports research");
  await page.getByRole("dialog").getByRole("button", { name: "Create group" }).click();
  await page.getByRole("button", { name: /^More actions for Basketball event/ }).click();
  await page.getByRole("menuitem", { name: "Move to group" }).click();
  await page.getByRole("dialog").getByRole("radio", { name: "Sports research" }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Move" }).click();
  await page.getByRole("button", { name: "Sports research", exact: true }).waitFor();
  const search = page.getByRole("searchbox", { name: "Search names, websites, or URLs" });
  await search.fill("zzz-nothing");
  await page.getByRole("heading", { name: "No scans match your filters" }).waitFor();
  await search.fill("basketball");
  await page.getByRole("heading", { name: "Basketball event" }).waitFor();
  await search.fill("");

  await page.getByRole("button", { name: /^More actions for Basketball event/ }).click();
  await page.getByRole("menuitem", { name: "Share this scan" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Create link" }).click();
  const second = await page.getByRole("dialog").getByRole("textbox", { name: "Share link" }).inputValue();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  const secondId = second.split("#")[1];
  const publicShare = () =>
    vpage.evaluate(async (id) => (await (await fetch("/api/shared", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })).json()).share, secondId);
  assert.ok((await publicShare()).screenshot, "the screenshot is included by default");
  await page.goto(`${app.base}/shares?link=${secondId}`);
  const editor = page.getByRole("dialog");
  await editor.getByRole("heading", { name: "Sharing settings" }).waitFor();
  await editor.getByRole("switch", { name: "Include page screenshot" }).click();
  await editor.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Link settings saved. The link address is unchanged.").waitFor();
  assert.equal((await publicShare()).screenshot, null, "the public copy lost its screenshot");
  assert.equal((await page.evaluate(async () => (await (await fetch("/api/shares")).json()).find((x) => x.status === "active").url)), second, "same address");

  step("share links: inherited group, private name, address on demand, menus reachable at the page edge");
  await page.goto(`${app.base}/shares`);
  await page.getByRole("heading", { name: "Sports research", exact: true }).waitFor();
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Rename link" }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Link name" }).fill("For security review");
  await page.getByRole("dialog").getByRole("button", { name: "Save name" }).click();
  await page.getByRole("heading", { name: "For security review" }).waitFor();
  assert.ok(!JSON.stringify(await publicShare()).includes("security review"), "the private name never reaches the public copy");
  await page.getByRole("button", { name: "View share link" }).first().click();
  assert.match(await page.getByRole("textbox", { name: "Share link" }).first().inputValue(), /\/s#[A-Za-z0-9_-]{22}$/);
  assert.equal(await page.getByRole("link", { name: "Open shared report" }).first().getAttribute("target"), "_blank");
  const last = page.getByRole("button", { name: /^More actions for/ }).last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  const del = page.getByRole("menuitem", { name: "Delete link" });
  const box = await del.boundingBox();
  const view = page.viewportSize();
  assert.ok(box.y >= 0 && box.y + box.height <= view.height && box.x >= 0 && box.x + box.width <= view.width, "the last menu item is inside the viewport");
  assert.ok(await del.evaluate((el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el === t || el.contains(t); }), "the last menu item receives the click");
  await page.keyboard.press("Escape");
  await del.waitFor({ state: "hidden" });

  step("a bad or unknown link says so");
  await vpage.goto(`${app.base}/s#nope`);
  await vpage.getByText("this link isn't complete").waitFor();
  await vpage.goto(`${app.base}/s#${"A".repeat(22)}`);
  await vpage.getByText("this link doesn't exist").waitFor();

  step("another account sees none of it");
  fake.who.sub = "e2e-other";
  fake.who.email = "other@example.com";
  const other = await browser.newContext();
  const opage = await other.newPage();
  await opage.goto(app.base);
  await opage.getByRole("button", { name: "Account menu", exact: true }).click();
  await opage.getByRole("menuitem", { name: "Sign in" }).click();
  await opage.getByRole("link", { name: "Continue with Google" }).click();
  await opage.getByRole("dialog").getByRole("button", { name: "skip for now" }).click();
  await opage.getByRole("button", { name: "account" }).waitFor();
  const scanId = new URL(page.url()).searchParams.get("scan") ?? (await db.prepare("SELECT id FROM scans").get().id);
  await opage.goto(`${app.base}/?scan=${scanId}`);
  await opage.getByText("This scan was deleted or has expired").waitFor();
  await opage.goto(`${app.base}/history`);
  await opage.getByRole("heading", { name: "No saved scans yet" }).waitFor();

  step("the tour runs on the sample scan, never a real one, and closes with Esc");
  const callsBefore = scanCalls();
  await page.goto(`${app.base}/?tour=1`);
  await page.getByText("Illustrative data from a made-up site").waitFor();
  await page.getByRole("button", { name: /^1\/\d+$/ }).waitFor(); // the step counter, e.g. 1/13
  if (shots) await page.screenshot({ path: join(shots, "tour-1.png") });
  await page.getByText(/voice generated by A\.I\./i).first().waitFor();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: /^2\/\d+$/ }).waitFor(); // the step counter, e.g. 1/13
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: /^3\/\d+$/ }).waitFor(); // the step counter, e.g. 1/13
  await page.waitForTimeout(400);
  if (shots) await page.screenshot({ path: join(shots, "tour-3.png") });
  await page.keyboard.press("Escape");
  await page.waitForURL(`${app.base}/`);
  assert.equal(scanCalls(), callsBefore, "the tour never scans");

  step("settings open on each tab; delete shows the person's own numbers");
  await page.goto(`${app.base}/settings/profile`);
  await page.getByText("Settings", { exact: true }).first().waitFor();
  if (shots) await page.screenshot({ path: join(shots, "settings-profile.png") });
  await page.goto(`${app.base}/settings/delete`);
  await page.getByText(/continue/i).first().waitFor();
  if (shots) await page.screenshot({ path: join(shots, "settings-delete.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${app.base}/settings/experience`);
  await page.getByText("Settings", { exact: true }).first().waitFor();
  const settingsWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(settingsWidth <= 390, `settings fit a phone (${settingsWidth}px)`);
  if (shots) await page.screenshot({ path: join(shots, "settings-phone.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 860 });

  step("settings: a name saves only when valid; presets follow the number; sharing saves explicitly; delete needs a method and the typed word");
  await page.goto(`${app.base}/settings/profile`);
  const saveName = page.getByRole("button", { name: "Save name" });
  await saveName.waitFor();
  assert.ok(await saveName.isDisabled(), "nothing to save yet");
  await page.getByLabel("Display name").fill("a");
  assert.ok(await saveName.isDisabled(), "one character is not a name");
  await page.getByLabel("Display name").fill("E2E Tester");
  await saveName.click();
  await page.getByText("Name saved.").waitFor();
  await page.getByLabel("Display name").fill("E2E Person"); // later steps look for this name
  await saveName.click();
  await page.getByText("Name saved.").waitFor();
  await page.goto(`${app.base}/settings/scans`);
  await page.getByLabel("Reuse saved results", { exact: false }).first().waitFor();
  await page.locator("input[type=number]").first().fill("360");
  await page.getByRole("radio", { name: "6 hours", checked: true }).waitFor();
  await page.locator("input[type=number]").first().fill("45");
  await page.getByRole("radio", { name: "Custom", checked: true }).first().waitFor();
  await page.locator("input[type=number]").first().fill("5000");
  await page.getByText("Use a whole number from 0 to 1440.").waitFor();
  assert.ok(await page.getByRole("button", { name: "Save changes" }).isDisabled(), "an out-of-range number cannot be saved");
  await page.goto(`${app.base}/settings/sharing`);
  await page.getByRole("button", { name: "Save changes" }).waitFor();
  await page.getByRole("switch").first().click(); // the screenshot default, on: turning it off is only a draft
  const stored = await page.evaluate(async () => (await (await fetch("/api/me")).json()).user.prefs.shareScreenshot);
  assert.equal(stored, true, "a toggle is not saved until Save changes");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Saved", { exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => (await (await fetch("/api/me")).json()).user.prefs.shareScreenshot), false);
  await page.goto(`${app.base}/settings/delete`);
  await page.getByRole("button", { name: "Continue to delete" }).click();
  const destroy = page.locator("button[type=submit]");
  await destroy.waitFor();
  assert.ok(await destroy.isDisabled(), "no method chosen, nothing typed");
  await page.getByText("Recoverable for 7 days").click();
  assert.ok(await destroy.isDisabled(), "a method alone is not enough");
  await page.getByLabel(/Type delete to confirm/).fill("delete");
  assert.equal((await destroy.textContent()).trim(), "Delete with 7-day recovery");
  assert.ok(await destroy.isEnabled());
  await page.getByText("Delete now").click();
  assert.equal((await destroy.textContent()).trim(), "Delete permanently");
  await page.getByRole("button", { name: "Back" }).click(); // nothing is deleted: the flow only goes back
  await page.getByRole("button", { name: "Continue to delete" }).waitFor();

  step("sign out clears this account's copies from the browser");
  const before = await page.evaluate(countLocal);
  assert.ok(before.mine > 0, "an offline copy existed");
  await page.goto(app.base);
  await page.getByRole("button", { name: "E2E Person" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Account menu", exact: true }).waitFor();
  const after = await page.evaluate(countLocal);
  assert.equal(after.mine, 0);
  await page.goto(`${app.base}/?scan=${scanId}`);
  await page.getByText("Sign in to open your saved scans.").waitFor();

  console.log("e2e: all steps passed");
} finally {
  await browser.close();
  await app.close();
  await fake.close();
}

// In the page: how many IndexedDB copies belong to an account partition.
function countLocal() {
  return new Promise((resolve) => {
    const open = indexedDB.open("sluicify", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("scans");
    open.onsuccess = () => {
      const req = open.result.transaction("scans").objectStore("scans").getAllKeys();
      req.onsuccess = () => resolve({ mine: req.result.filter((k) => String(k).startsWith("u:")).length });
    };
  });
}
