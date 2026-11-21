// Layout regressions in real engines (Chromium and, where installed, WebKit and Firefox) at phone, desktop
// and short-screen sizes: every action menu is fully visible and clickable (never clipped by its row, group
// or list), the report tabs show each label once and fit, the filter date fields stack without overlapping,
// the empty states are calm, and the floating Scan button never covers the footer links.
// Same setup as flow.e2e.js: real build and server, a LOCAL FAKE sign-in provider and a fake scanner.
//
//   npm --prefix web run build && npm --prefix server run test:e2e
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium, firefox, webkit } from "playwright";

// BROWSER_CHANNEL=chrome runs the Chromium engine on an installed Chrome (like the other e2e files), for machines without
// Playwright's own Chromium. Unset (CI), Playwright's bundled Chromium is used.
const channel = process.env.BROWSER_CHANNEL || undefined;
import { openDb } from "../src/db/db.js";
import { config } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createProviders } from "../src/auth/providers.js";
import { startFakeProvider } from "../test/helpers/fakeProvider.js";
import { fakeScanner } from "../test/helpers/fakeScanner.js";

const fake = await startFakeProvider();
const db = openDb(join(mkdtempSync(join(tmpdir(), "sluicify-layout-")), "sluicify.db"));
// WebKit refuses the Secure sign-in cookie over plain http, so serve over https with a throwaway
// self-signed certificate (needs the openssl command; without it WebKit is skipped).
const dir = mkdtempSync(join(tmpdir(), "sluicify-cert-"));
let tls = null;
try {
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  tls = { key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) };
} catch {
  console.log("- openssl not found: serving over http, WebKit will be skipped");
}
const server = tls ? createTlsServer(tls) : createServer();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `${tls ? "https" : "http"}://127.0.0.1:${server.address().port}`;
const cfg = {
  ...config,
  publicUrl: base,
  dailyUserScanLimit: 1000,
  google: { clientId: fake.clientId, clientSecret: fake.clientSecret, issuer: fake.issuer },
  github: { clientId: fake.clientId, clientSecret: fake.clientSecret, baseUrl: fake.issuer, apiUrl: fake.issuer },
};
server.on("request", createApp({ db, config: cfg, providers: createProviders(cfg), scanner: fakeScanner() }));

const SIZES = [
  { name: "320", width: 320, height: 568, phone: true },
  { name: "360", width: 360, height: 740, phone: true },
  { name: "390", width: 390, height: 844, phone: true },
  { name: "430", width: 430, height: 932, phone: true },
  { name: "desktop", width: 1280, height: 800, phone: false },
  { name: "short desktop", width: 1100, height: 420, phone: false },
];

// Open every menu on the page in turn at several scroll positions: each must sit inside the visible area
// and its last item must be what a click at its centre lands on. Returns the problems found.
async function sweepMenus(page) {
  return page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const bad = [];
    let opened = 0;
    for (const f of [0, 0.5, 1]) {
      window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * f);
      await wait(120);
      for (const t of document.querySelectorAll('[aria-haspopup="menu"]')) {
        const r0 = t.getBoundingClientRect();
        if (r0.bottom < 0 || r0.top > innerHeight) continue;
        t.click();
        await wait(100);
        const menus = document.querySelectorAll('[role="menu"]');
        const label = t.getAttribute("aria-label");
        if (menus.length !== 1) {
          bad.push(`${label}: ${menus.length} menus open`);
          continue;
        }
        const m = menus[0];
        const items = [...m.querySelectorAll('[role="menuitem"]')];
        const last = items.at(-1);
        last.scrollIntoView({ block: "nearest" });
        await wait(40);
        const q = last.getBoundingClientRect();
        const mr = m.getBoundingClientRect();
        const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
        if (!(mr.top >= -0.5 && mr.bottom <= innerHeight + 0.5 && mr.left >= -0.5 && mr.right <= innerWidth + 0.5)) bad.push(`${label}: menu leaves the screen`);
        if (!(last === hit || last.contains(hit))) bad.push(`${label}: last item (${last.textContent}) is covered`);
        if (t.getAttribute("aria-expanded") !== "true") bad.push(`${label}: trigger not marked expanded`);
        if (document.documentElement.scrollWidth > innerWidth) bad.push(`${label}: page scrolls sideways`);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await wait(50);
        opened++;
      }
    }
    return { opened, bad };
  });
}

const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function seed(page) {
  return page.evaluate(async () => {
    const j = (m, u, b) => fetch(u, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }).then((r) => (r.status === 204 ? null : r.json()));
    const ids = [];
    for (const p of ["a", "b", "c", "d", "e"]) ids.push((await j("POST", "/api/scan", { url: `https://93.184.215.14/${p}` })).id);
    const work = await j("POST", "/api/scan-groups", { name: "Work" });
    const research = await j("POST", "/api/scan-groups", { name: "Research with a rather long group name" });
    await j("POST", "/api/scan-groups", { name: "Empty" });
    await j("PATCH", `/api/scans/${ids[0]}`, { groupId: work.id, name: "A very long private scan name that has to truncate instead of pushing the actions off the screen" });
    await j("PATCH", `/api/scans/${ids[1]}`, { groupId: work.id });
    await j("PATCH", `/api/scans/${ids[2]}`, { groupId: research.id });
    for (const [i, n] of [[0, 2], [2, 1], [4, 1]]) for (let k = 0; k < n; k++) await j("POST", `/api/scans/${ids[i]}/shares`, { hours: 168, name: k ? "For security review" : undefined });
    return ids;
  });
}

// One Chromium sign-in makes the session (and the sample data); every engine reuses its cookies.
const session = await (async () => {
  const b = await chromium.launch({ channel });
  const c = await b.newContext({ ignoreHTTPSErrors: true });
  const page = await c.newPage();
  fake.who.sub = "layout-user";
  fake.who.email = "layout@example.com";
  await page.goto(`${base}/auth/google/start`);
  await page.waitForURL(`${base}/?signin=ok`);
  const ids = await seed(page);
  const cookies = await c.cookies();
  await b.close();
  return { cookies, ids };
})();

// An account with groups but no scans or links: the plain "nothing yet" state, no empty group blocks beside it.
const bare = await (async () => {
  const b = await chromium.launch({ channel });
  const c = await b.newContext({ ignoreHTTPSErrors: true });
  const page = await c.newPage();
  fake.who.sub = "layout-bare";
  fake.who.email = "bare@example.com";
  await page.goto(`${base}/auth/google/start`);
  await page.waitForURL(`${base}/?signin=ok`);
  await page.evaluate(async () => {
    for (const name of ["Work", "Research"]) await fetch("/api/scan-groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
  });
  const cookies = await c.cookies();
  await b.close();
  return cookies;
})();

const engines = [["chromium", chromium], ["webkit", webkit], ["firefox", firefox]];
let ran = 0;
try {
  for (const [engineName, engine] of engines) {
    let browser;
    if (engineName === "webkit" && !tls) continue;
    try {
      browser = await engine.launch(engineName === "chromium" ? { channel } : {});
    } catch {
      console.log(`- ${engineName}: not installed here, skipped`);
      continue;
    }
    ran++;
    try {
      for (const size of SIZES) {
        const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: size.width, height: size.height }, hasTouch: size.phone, isMobile: size.phone && engineName !== "firefox" });
        const page = await ctx.newPage();
        const where = `${engineName} ${size.name}`;
        await ctx.addCookies(session.cookies);
        const ids = session.ids;

        // My scans: menus, then the new-group action on the heading row, then the date fields.
        await page.goto(`${base}/history`);
        await page.getByRole("heading", { name: "Work", exact: true }).waitFor();
        const heading = await page.evaluate(() => {
          const h = document.querySelector("h1").getBoundingClientRect();
          const b = [...document.querySelectorAll("button")].find((x) => x.textContent.includes("New group")).getBoundingClientRect();
          const s = document.querySelector('input[type="search"]').getBoundingClientRect();
          return { sameRow: Math.abs(h.top + h.height / 2 - (b.top + b.height / 2)) < 20, above: b.bottom <= s.top };
        });
        assert.ok(heading.sameRow && heading.above, `${where}: New group sits on the My scans heading row, above search`);
        let res = await sweepMenus(page);
        assert.ok(res.opened >= 3, `${where}: opened ${res.opened} menus on My scans`);
        assert.deepEqual(res.bad, [], `${where}: My scans menus`);
        assert.ok(await noSideScroll(page), `${where}: My scans has no sideways scroll`);

        await page.getByRole("button", { name: /^Filters/ }).click();
        const panel = page.getByRole("dialog", { name: "Filters" });
        const from = panel.getByLabel("From", { exact: true });
        const to = panel.getByLabel("To", { exact: true });
        await from.waitFor();
        const geo = await panel.evaluate((el) => {
          const [a, b] = el.querySelectorAll('input[type="date"]');
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return {
            overlap: !(ra.right <= rb.left + 0.5 || rb.right <= ra.left + 0.5 || ra.bottom <= rb.top + 0.5 || rb.bottom <= ra.top + 0.5),
            tall: Math.min(ra.height, rb.height),
            inside: ra.left >= box.left - 0.5 && ra.right <= box.right + 0.5 && rb.left >= box.left - 0.5 && rb.right <= box.right + 0.5,
            stacked: rb.top >= ra.bottom - 0.5,
            cues: [...el.querySelectorAll(".date-cue")].length,
          };
        });
        assert.ok(!geo.overlap, `${where}: From and To do not overlap`);
        assert.ok(geo.inside, `${where}: date fields stay inside the filters panel`);
        assert.ok(geo.tall >= 44 - 0.5 || !size.phone, `${where}: date fields are at least 44px tall on a phone (${geo.tall})`);
        if (size.phone) assert.ok(geo.stacked, `${where}: From and To stack on a phone`);
        if (engineName !== "firefox") assert.equal(geo.cues, 2, `${where}: empty date fields show a Choose date cue`);
        assert.ok(await noSideScroll(page), `${where}: filters panel does not scroll the page sideways`);
        await from.fill("2026-11-20");
        await to.fill("2026-11-10");
        await panel.getByText("To can't be earlier than From.").waitFor();
        await from.fill("");
        await panel.getByText("To can't be earlier than From.").waitFor({ state: "detached" });
        await to.fill("");
        await page.keyboard.press("Escape");

        // The empty-group state is calm, says what is true, and has one way out.
        await page.getByRole("button", { name: /^Filters/ }).click();
        await page.getByRole("dialog", { name: "Filters" }).getByRole("combobox", { name: "Group" }).selectOption({ label: "Empty" });
        await page.keyboard.press("Escape");
        await page.getByRole("heading", { name: "No scans in Empty" }).waitFor();
        assert.equal(await page.getByRole("button", { name: "View all scans" }).count(), 1, `${where}: one recovery action`);
        assert.equal(await page.getByRole("button", { name: "Clear all" }).count(), 0, `${where}: no second copy of the same action`);
        await page.getByRole("button", { name: "View all scans" }).click();
        await page.getByRole("heading", { name: "Work", exact: true }).waitFor();

        // Share links: grouped like My scans, menus reachable, address on demand.
        await page.goto(`${base}/shares`);
        await page.getByRole("heading", { name: "Work", exact: true }).waitFor();
        res = await sweepMenus(page);
        assert.ok(res.opened >= 3, `${where}: opened ${res.opened} menus on Share links`);
        assert.deepEqual(res.bad, [], `${where}: Share links menus`);
        assert.ok(await noSideScroll(page), `${where}: Share links has no sideways scroll`);
        await page.getByRole("button", { name: "View share link" }).first().click();
        assert.match(await page.getByRole("textbox", { name: "Share link" }).first().inputValue(), /\/s#[A-Za-z0-9_-]{22}$/);
        assert.ok(await noSideScroll(page), `${where}: the revealed address stays inside the page`);
        await page.getByRole("button", { name: "View share link" }).first().click();
        await page.goto(`${base}/shares?scan=${ids[0]}`);
        await page.getByRole("button", { name: "Show all links" }).first().click();
        await page.getByRole("button", { name: /Remove filter: Scan/ }).waitFor({ state: "detached" });
        assert.ok((await page.getByRole("heading", { level: 3 }).count()) >= 4, `${where}: Show all links refreshes the list`);

        // Groups but nothing saved: one plain empty state on each page.
        const bareCtx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: size.width, height: size.height } });
        await bareCtx.addCookies(bare);
        const bp = await bareCtx.newPage();
        await bp.goto(`${base}/history`);
        await bp.getByRole("heading", { name: "No saved scans yet" }).waitFor();
        assert.equal(await bp.getByText("Use Move to group").count(), 0, `${where}: no empty group blocks beside the My scans empty state`);
        await bp.goto(`${base}/shares`);
        await bp.getByRole("heading", { name: "No share links yet" }).waitFor();
        assert.equal(await bp.getByText("No links for scans in this group yet.").count(), 0, `${where}: no empty group blocks beside the Share links empty state`);
        await bareCtx.close();

        // A saved report: four tabs, each label drawn once, all inside the row (or the row scrolls, not the page).
        await page.goto(`${base}/?scan=${ids[0]}`);
        await page.getByRole("tab", { name: /^Cookies/ }).waitFor();
        const tabs = await page.evaluate(() => {
          const list = document.querySelector('[role="tablist"]');
          const l = list.getBoundingClientRect();
          return {
            count: list.querySelectorAll('[role="tab"]').length,
            labels: [...list.querySelectorAll('[role="tab"]')].map((t) => t.textContent),
            copies: list.querySelectorAll('[aria-hidden="true"]').length,
            fits: list.scrollWidth <= list.clientWidth + 1,
            lastInside: list.lastElementChild.getBoundingClientRect().right <= l.right + 1,
          };
        });
        assert.equal(tabs.count, 4, `${where}: four tabs`);
        assert.equal(tabs.copies, 0, `${where}: no second, hidden copy of the labels`);
        assert.ok(tabs.fits || size.width <= 320, `${where}: the tabs fit without scrolling (${tabs.labels.join(", ")})`);
        for (const name of ["Requests", "Media", "Cookies", "Verdict"]) {
          await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
          assert.equal(await page.getByRole("tab", { selected: true }).count(), 1, `${where}: one selected tab after choosing ${name}`);
          assert.ok(await noSideScroll(page), `${where}: ${name} tab has no sideways scroll`);
        }
        res = await sweepMenus(page);
        assert.deepEqual(res.bad, [], `${where}: report menus`);

        // The floating Scan button leaves every footer link reachable on a phone.
        if (size.phone) {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          const clear = await page.evaluate(() => {
            const scan = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Scan")?.getBoundingClientRect();
            const links = [...document.querySelectorAll("footer a")].map((a) => a.getBoundingClientRect());
            return scan ? links.every((l) => l.bottom <= scan.top + 0.5 || l.top >= scan.bottom - 0.5 || l.right <= scan.left || l.left >= scan.right) : true;
          });
          assert.ok(clear, `${where}: the Scan button does not cover a footer link`);
        }
        console.log(`- ${where}: ok`);
        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  }
  assert.ok(ran > 0, "at least one browser engine ran");
  console.log("layout e2e: all checks passed");
} finally {
  server.close();
  server.closeAllConnections();
  await fake.close();
}
