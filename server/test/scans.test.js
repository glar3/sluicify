import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/db.js";
import { cleanup } from "../src/db/maintenance.js";
import { MAX_SCANS } from "../src/store/scans.js";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const URL1 = "https://93.184.215.14/page?token=SECRET-QUERY&x=1#frag";

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

async function setup({ config = {}, ...opts } = {}) {
  const scanner = opts.scanner ?? fakeScanner();
  const clock = opts.clock ?? { now: Date.UTC(2026, 10, 15, 12) };
  const app = await startApp({ fake, scanner, clock, config: { dailyUserScanLimit: 1000, ...config }, db: opts.db });
  const user = async (sub) => {
    const b = client(app.base);
    await signIn(b, fake, "google", { sub });
    return b;
  };
  const scan = async (b, url = URL1, rescan) =>
    (await b.request("/api/scan", { method: "POST", body: rescan ? { url, rescan } : { url } })).json();
  return { app, scanner, clock, user, scan };
}

test("signed out: scans run every time and nothing is saved on the server", async () => {
  const { app, scanner, scan } = await setup();
  const anon = client(app.base);
  const first = await scan(anon);
  assert.equal(first.saved, false);
  assert.equal(first.id, undefined);
  await scan(anon);
  assert.equal(scanner.calls, 2, "no cross-visitor reuse");
  assert.equal(app.db.prepare("SELECT count(*) n FROM scans").get().n, 0);
  await app.close();
});

test("signed in: a repeat within 1 hour reuses the saved scan; at 1 hour it scans again", async () => {
  const { app, scanner, clock, user, scan } = await setup();
  const a = await user("g-a");
  const first = await scan(a);
  assert.equal(first.saved, true);
  assert.equal(first.cached, false);
  assert.equal(first.freshUntil, first.capturedAt + HOUR);

  clock.now = first.capturedAt + HOUR - 1;
  const reused = await scan(a);
  assert.equal(reused.cached, true);
  assert.equal(reused.id, first.id);
  assert.equal(reused.capturedAt, first.capturedAt, "reuse doesn't touch the clocks");
  assert.equal(scanner.calls, 1);

  clock.now = first.capturedAt + HOUR; // the boundary: no longer fresh
  const again = await scan(a);
  assert.equal(again.cached, false);
  assert.notEqual(again.id, first.id);
  assert.equal(scanner.calls, 2);
  await app.close();
});

test("Rescan always scans and makes a new version; the old one stays", async () => {
  const { app, scanner, user, scan } = await setup();
  const a = await user("g-a");
  const first = await scan(a);
  const fresh = await scan(a, URL1, true);
  assert.equal(scanner.calls, 2);
  assert.notEqual(fresh.id, first.id);
  const list = await (await a.request("/api/scans")).json();
  assert.deepEqual(list.map((s) => s.id).sort(), [first.id, fresh.id].sort());
  await app.close();
});

test("the recent-scans list carries the scan's private name and group (the start page shows the name)", async () => {
  const { app, user, scan } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const group = await (await a.request("/api/scan-groups", { method: "POST", body: { name: "Work" } })).json();
  assert.equal((await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { name: "My pricing page", groupId: group.id } })).status, 204);
  const [row] = await (await a.request("/api/scans")).json();
  assert.deepEqual([row.id, row.name, row.groupId], [s.id, "My pricing page", group.id]);
  assert.equal((await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { name: null, groupId: null } })).status, 204);
  const [cleared] = await (await a.request("/api/scans")).json();
  assert.deepEqual([cleared.name, cleared.groupId], [null, null], "cleared fields come back as null, not missing");
  await app.close();
});

test("accounts never see or reuse each other's scans", async () => {
  const { app, scanner, user, scan } = await setup();
  const a = await user("g-a");
  const b = await user("g-b");
  const mine = await scan(a);
  const theirs = await scan(b); // same URL, other account: a real scan
  assert.equal(scanner.calls, 2);
  assert.equal(theirs.cached, false);

  assert.equal((await b.request(`/api/scans/${mine.id}`)).status, 404);
  assert.equal((await b.request(`/api/scans/${mine.id}/screenshot`)).status, 404);
  assert.equal((await b.request(`/api/scans/${mine.id}`, { method: "DELETE", body: {} })).status, 404);
  assert.deepEqual((await (await b.request("/api/scans")).json()).map((s) => s.id), [theirs.id]);
  assert.equal((await a.request(`/api/scans/${mine.id}`)).status, 200, "still there for its owner");
  assert.equal((await client(app.base).request("/api/scans")).status, 401);
  await app.close();
});

test("reopening reads the saved copy, even when stale, without scanning or moving its clocks", async () => {
  const { app, scanner, clock, user, scan } = await setup();
  const a = await user("g-a");
  const first = await scan(a);
  const before = app.db.prepare("SELECT captured_at, expires_at FROM scans").get();
  clock.now += 5 * HOUR;
  const reopened = await (await a.request(`/api/scans/${first.id}`)).json();
  assert.equal(scanner.calls, 1);
  assert.equal(reopened.id, first.id);
  assert.ok(reopened.freshUntil < clock.now, "stale, and says so");
  assert.equal(reopened.total, first.total);
  assert.deepEqual(app.db.prepare("SELECT captured_at, expires_at FROM scans").get(), before);
  assert.equal((await a.request(`/api/scans/${first.id}/screenshot`)).headers.get("content-type"), "image/jpeg");
  await app.close();
});

test("scans are deleted 30 days after capture: unreachable at once, removed by cleanup", async () => {
  const { app, clock, user, scan } = await setup();
  const a = await user("g-a");
  const first = await scan(a);
  assert.equal(first.expiresAt, first.capturedAt + 30 * DAY);
  clock.now = first.expiresAt - 1;
  await signIn(a, fake, "google", { sub: "g-a" }); // the old session went idle long ago
  assert.equal((await a.request(`/api/scans/${first.id}`)).status, 200);
  clock.now = first.expiresAt;
  assert.equal((await a.request(`/api/scans/${first.id}`)).status, 404);
  assert.deepEqual(await (await a.request("/api/scans")).json(), []);
  assert.equal(app.db.prepare("SELECT count(*) n FROM scans").get().n, 1, "still on disk until cleanup");
  cleanup(app.db, clock.now);
  assert.equal(app.db.prepare("SELECT count(*) n FROM scans").get().n, 0);
  await app.close();
});

test("settings: bounds are enforced; shortening history pulls in old deadlines, lengthening doesn't extend them", async () => {
  const { app, clock, user, scan, scanner } = await setup();
  const a = await user("g-a");
  const patch = (body) => a.request("/api/me/settings", { method: "PATCH", body });

  for (const bad of [{ historyDays: 0 }, { historyDays: 91 }, { freshSeconds: -1 }, { shareHours: 721 }, { historyDays: 1.5 }, { nope: 1 }, {}]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  }

  const old = await scan(a);
  clock.now += 2 * DAY;
  const recent = await scan(a, URL1, true);
  assert.deepEqual(await (await patch({ historyDays: 1 })).json(), { freshSeconds: 3600, historyDays: 1, shareHours: 168 });
  assert.equal((await a.request(`/api/scans/${old.id}`)).status, 404, "older than the new limit: gone now");
  const kept = app.db.prepare("SELECT expires_at FROM scans WHERE id = ?").get(recent.id);
  assert.equal(kept.expires_at, recent.capturedAt + DAY);

  await patch({ historyDays: 90 });
  assert.equal(app.db.prepare("SELECT expires_at FROM scans WHERE id = ?").get(recent.id).expires_at, recent.capturedAt + DAY);
  assert.equal((await a.request(`/api/scans/${old.id}`)).status, 404, "never revived");

  await patch({ freshSeconds: 0 });
  await scan(a);
  await scan(a);
  assert.equal(scanner.calls, 4, "freshness 0: every Scan scans");
  await app.close();
});

test("history is capped per account; a full history still shows the scan but doesn't save it", async () => {
  const { app, user, scan } = await setup();
  const a = await user("g-a");
  for (let i = 0; i < MAX_SCANS; i++) assert.equal((await scan(a, `https://93.184.215.14/p${i}`)).saved, true);
  const over = await scan(a, "https://93.184.215.14/one-more");
  assert.equal(over.saved, false);
  assert.equal(over.notSaved, "full");
  assert.ok(over.total > 0);
  await app.close();
});

test("saved scans keep no cookies, credentials, secret query values or fragments", async () => {
  const { app, user, scan } = await setup();
  const a = await user("g-a");
  const result = await scan(a);
  const stored = app.db.prepare("SELECT url, snapshot FROM scans").get();
  const everything = JSON.stringify(result) + stored.snapshot + stored.url;
  for (const secret of ["SECRET-COOKIE-VALUE", "SECRET-BEARER", "SECRET-CUSTOM", "SECRET-TOKEN", "SECRET-FRAGMENT", "SECRET-SESSION", "SECRET-SIG", "SECRET-QUERY", "#frag"]) {
    assert.ok(!everything.includes(secret), secret);
  }
  const entry = result.groups.api?.[0] ?? Object.values(result.groups).flat()[0];
  assert.deepEqual(Object.keys(entry.headers).sort(), ["accept", "referer"]);
  assert.match(stored.url, /token=%5Bredacted%5D&x=1$/);
  await app.close();
});

test("a screenshot that isn't a real JPEG is not stored", async () => {
  const { app, user, scan } = await setup({ scanner: fakeScanner({ screenshot: "data:text/html;base64,PHNjcmlwdD4=" }) });
  const a = await user("g-a");
  const result = await scan(a);
  assert.equal(result.screenshot, null);
  assert.equal(app.db.prepare("SELECT screenshot FROM scans").get().screenshot, null);
  await app.close();
});

test("two identical scans at once run one browser and save one row", async () => {
  const { app, user, scan, scanner } = await setup({ scanner: fakeScanner({ delayMs: 50 }) });
  const a = await user("g-a");
  const [x, y] = await Promise.all([scan(a), scan(a)]);
  assert.equal(scanner.calls, 1);
  assert.equal(x.id, y.id);
  assert.equal(app.db.prepare("SELECT count(*) n FROM scans").get().n, 1);
  await app.close();
});

test("saved scans survive a restart on the same database file", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "sluicify-")), "sluicify.db");
  const one = await setup({ db: openDb(file) });
  const a = await one.user("g-a");
  const saved = await one.scan(a);
  await one.app.close();
  one.app.db.close();

  const two = await setup({ db: openDb(file), clock: one.clock });
  const b = client(two.app.base);
  for (const [k, v] of a.jar) b.jar.set(k, v);
  const reopened = await (await b.request(`/api/scans/${saved.id}`)).json();
  assert.equal(reopened.capturedAt, saved.capturedAt);
  assert.equal(two.scanner.calls, 0);
  await two.app.close();
});

test("export holds the account's data; clearing history and deleting the account remove it", async () => {
  const { app, user, scan } = await setup();
  const a = await user("g-a");
  await scan(a);
  const res = await a.request("/api/me/export");
  assert.match(res.headers.get("content-disposition"), /attachment/);
  const data = await res.json();
  assert.equal(data.scans.length, 1);
  assert.equal(data.account.signIns[0].provider, "google");
  assert.ok(!JSON.stringify(data).includes("base64"), "no screenshots");

  assert.equal((await a.request("/api/scans", { method: "DELETE", body: {} })).status, 400);
  assert.deepEqual(await (await a.request("/api/scans", { method: "DELETE", body: { confirm: "clear" } })).json(), { deleted: 1 });

  await scan(a, URL1, true);
  await a.request("/api/me", { method: "DELETE", body: { confirm: "delete" } });
  assert.equal(app.db.prepare("SELECT count(*) n FROM scans").get().n, 0);
  await app.close();
});

test("scan rate limits: per IP signed out, per account signed in; reuses are free", async () => {
  const { app, user, scan } = await setup({ config: { dailyScanLimit: 2, dailyUserScanLimit: 2 } });
  const anon = client(app.base);
  await scan(anon);
  await scan(anon);
  assert.equal((await anon.request("/api/scan", { method: "POST", body: { url: URL1 } })).status, 429);

  const a = await user("g-a");
  await scan(a);
  for (let i = 0; i < 5; i++) assert.equal((await scan(a)).cached, true);
  await scan(a, URL1, true);
  assert.equal((await a.request("/api/scan", { method: "POST", body: { url: URL1, rescan: true } })).status, 429);
  await app.close();
});

test("scan input is validated and private addresses stay blocked", async () => {
  const { app, user } = await setup();
  const a = await user("g-a");
  for (const body of [{}, { url: 5 }, { url: URL1, rescan: "yes" }]) {
    assert.equal((await a.request("/api/scan", { method: "POST", body })).status, 400, JSON.stringify(body));
  }
  for (const url of ["http://127.0.0.1/", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd", "javascript:alert(1)"]) {
    assert.equal((await a.request("/api/scan", { method: "POST", body: { url } })).status, 400, url);
  }
  await app.close();
});

// ---- Video stills: live result only ------------------------------------------

const STILL = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 1, 2, 3]).toString("base64")}`;
const MANIFEST = "https://video.example/live/master.m3u8";
const MP4 = "https://video.example/clip.mp4";

function videoScanner(videos) {
  const base = fakeScanner();
  const scanner = async (u, o) => {
    scanner.calls++;
    const r = await base(u, o);
    for (const url of [MANIFEST, MP4]) {
      r.entries.push({ url, method: "GET", type: "media", status: 200, contentType: "video/mp4", size: 10, error: null, blocked: false, headers: {} });
    }
    return { ...r, videos };
  };
  scanner.calls = 0;
  return scanner;
}
const thumbs = (result) => Object.values(result.groups).flat().filter((e) => e.thumb).map((e) => [e.url, e.thumb]);

test("video stills attach to their request in the live result, signed out and signed in", async () => {
  const videos = [{ src: MP4, thumb: STILL }, { src: "blob:https://x.example/abc", thumb: STILL }];
  const { app, user, scan } = await setup({ scanner: videoScanner(videos) });
  const out = await scan(client(app.base));
  assert.deepEqual(thumbs(out).map(([u]) => u).sort(), [MANIFEST, MP4].sort());
  const a = await user("g-a");
  assert.equal(thumbs(await scan(a)).length, 2);
  await app.close();
});

test("a blob video is not guessed onto one of several manifests", async () => {
  const { app, scan } = await setup({
    scanner: async (u) => {
      const r = await fakeScanner()(u);
      for (const url of [MANIFEST, "https://video.example/other/master.m3u8"]) {
        r.entries.push({ url, method: "GET", type: "media", status: 200, contentType: "application/vnd.apple.mpegurl", size: 10, error: null, blocked: false, headers: {} });
      }
      return { ...r, videos: [{ src: "blob:https://x.example/abc", thumb: STILL }] };
    },
  });
  assert.equal(thumbs(await scan(client(app.base))).length, 0);
  await app.close();
});

test("video stills are never saved, so a reopened scan has none", async () => {
  const { app, user, scan } = await setup({ scanner: videoScanner([{ src: MP4, thumb: STILL }]) });
  const a = await user("g-a");
  const live = await scan(a);
  assert.equal(thumbs(live).length, 1);
  assert.ok(!app.db.prepare("SELECT snapshot FROM scans").get().snapshot.includes(STILL.slice(-12)));
  const reopened = await (await a.request(`/api/scans/${live.id}`)).json();
  assert.equal(thumbs(reopened).length, 0);
  await app.close();
});
