import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";
import { queryLibrary } from "../src/store/library.js";

const HOUR = 60 * 60 * 1000;

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

async function setup() {
  const clock = { now: Date.UTC(2026, 10, 15, 12) };
  const app = await startApp({ fake, scanner: fakeScanner(), clock, config: { dailyUserScanLimit: 1000 } });
  const user = async (sub) => {
    const b = client(app.base);
    await signIn(b, fake, "google", { sub });
    return b;
  };
  const scan = async (b, url = "https://93.184.215.14/page") => (await b.request("/api/scan", { method: "POST", body: { url, rescan: true } })).json();
  const json = (res) => res.json();
  return { app, clock, user, scan, json };
}

test("a scan can be named and filed privately, without touching its deletion date or address", async () => {
  const { app, user, scan, json } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const before = app.db.prepare("SELECT url, expires_at, captured_at FROM scans WHERE id = ?").get(s.id);
  const g = await json(await a.request("/api/scan-groups", { method: "POST", body: { name: "  Sports   research " } }));
  assert.equal(g.name, "Sports research");
  assert.equal((await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { name: "Basketball event", groupId: g.id } })).status, 204);
  const row = app.db.prepare("SELECT url, expires_at, captured_at, name, group_id FROM scans WHERE id = ?").get(s.id);
  assert.equal(row.url, before.url);
  assert.equal(row.expires_at, before.expires_at, "retention is unchanged");
  assert.equal(row.captured_at, before.captured_at);
  assert.equal(row.name, "Basketball event");
  assert.equal(row.group_id, g.id);

  const lib = await json(await a.request("/api/library"));
  assert.equal(lib.items[0].name, "Basketball event");
  assert.equal(lib.items[0].groupId, g.id);
  await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { name: "   " } }); // empty removes it
  assert.equal(app.db.prepare("SELECT name FROM scans WHERE id = ?").get(s.id).name, null);
  await app.close();
});

test("names and groups are validated", async () => {
  const { app, user, scan } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const patch = (body) => a.request(`/api/scans/${s.id}`, { method: "PATCH", body });
  assert.equal((await patch({ name: "x".repeat(81) })).status, 400);
  assert.equal((await patch({ name: "bad\u0000name" })).status, 400);
  assert.equal((await patch({ name: 5 })).status, 400);
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ groupId: "not-an-id" })).status, 400);
  assert.equal((await patch({ groupId: "A".repeat(22) })).status, 404, "no such group");
  const group = (name) => a.request("/api/scan-groups", { method: "POST", body: { name } });
  assert.equal((await group("")).status, 400);
  assert.equal((await group("x".repeat(41))).status, 400);
  assert.equal((await group("Work")).status, 201);
  assert.equal((await group("work")).status, 409, "names are unique ignoring case");
  await app.close();
});

test("another account can't see, rename, file or delete this account's scans and groups", async () => {
  const { app, user, scan, json } = await setup();
  const a = await user("g-a");
  const b = await user("g-b");
  const s = await scan(a);
  const g = await json(await a.request("/api/scan-groups", { method: "POST", body: { name: "Private" } }));
  await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { name: "Secret name", groupId: g.id } });

  const mine = await scan(b, "https://93.184.215.14/other");
  assert.equal((await b.request(`/api/scans/${s.id}`, { method: "PATCH", body: { name: "stolen" } })).status, 404);
  assert.equal((await b.request(`/api/scans/${mine.id}`, { method: "PATCH", body: { groupId: g.id } })).status, 404, "a group of someone else");
  assert.equal((await b.request(`/api/scan-groups/${g.id}`, { method: "PATCH", body: { name: "mine now" } })).status, 404);
  assert.equal((await b.request(`/api/scan-groups/${g.id}`, { method: "DELETE", body: {} })).status, 404);
  const libB = await json(await b.request("/api/library"));
  assert.deepEqual(libB.groups, []);
  assert.deepEqual(libB.items.map((i) => i.id), [mine.id]);
  assert.equal((await client(app.base).request("/api/library")).status, 401);
  assert.equal(app.db.prepare("SELECT name FROM scans WHERE id = ?").get(s.id).name, "Secret name");
  await app.close();
});

test("deleting a group keeps its scans, ungrouped, with the same deletion date", async () => {
  const { app, user, scan, json } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const g = await json(await a.request("/api/scan-groups", { method: "POST", body: { name: "Temp" } }));
  await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { groupId: g.id } });
  const expires = app.db.prepare("SELECT expires_at FROM scans WHERE id = ?").get(s.id).expires_at;
  const gone = await json(await a.request(`/api/scan-groups/${g.id}`, { method: "DELETE", body: {} }));
  assert.equal(gone.moved, 1);
  const row = app.db.prepare("SELECT group_id, expires_at FROM scans WHERE id = ?").get(s.id);
  assert.equal(row.group_id, null);
  assert.equal(row.expires_at, expires);
  await app.close();
});

test("names and groups never reach a share link or the public read", async () => {
  const { app, user, scan, json } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const g = await json(await a.request("/api/scan-groups", { method: "POST", body: { name: "GroupSecret" } }));
  await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { name: "NameSecret", groupId: g.id } });
  const made = await json(await a.request(`/api/scans/${s.id}/shares`, { method: "POST", body: {} }));
  const text = await (await client(app.base).request("/api/shared", { method: "POST", body: { id: made.id } })).text();
  assert.ok(!text.includes("NameSecret") && !text.includes("GroupSecret"));
  await app.close();
});

test("the library filters and pages across every saved scan", () => {
  const row = (id, url, extra = {}) => ({ id, url, name: null, group_id: null, captured_at: 1000, expires_at: 9e9, shares: 0, ...extra });
  const rows = [
    row("1", "https://www.espn.com/a", { captured_at: 3000, name: "Basketball final" }),
    row("2", "https://news.example.org/x", { captured_at: 2000, shares: 2 }),
    row("3", "https://espn.com/b", { captured_at: 1000, group_id: "G" }),
  ];
  const ids = (p) => p.items.map((r) => r.id);
  assert.deepEqual(ids(queryLibrary(rows, { q: "basket" })), ["1"], "name search");
  assert.deepEqual(ids(queryLibrary(rows, { q: "EXAMPLE.org" })), ["2"], "url search, any case");
  assert.deepEqual(ids(queryLibrary(rows, { host: "espn.com" })), ["1", "3"], "www is ignored");
  assert.deepEqual(ids(queryLibrary(rows, { sharing: true })), ["2"]);
  assert.deepEqual(ids(queryLibrary(rows, { group: "none" })), ["1", "2"]);
  assert.deepEqual(ids(queryLibrary(rows, { group: "G" })), ["3"]);
  assert.deepEqual(ids(queryLibrary(rows, { from: 1500, to: 2500 })), ["2"]);
  assert.deepEqual(ids(queryLibrary(rows, { sort: "oldest" }, ["G"])), ["2", "1", "3"], "ungrouped first, then groups");
  const paged = queryLibrary(rows, { limit: 1, offset: 1 });
  assert.equal(paged.total, 3);
  assert.deepEqual(ids(paged), ["2"]);
});

test("editing a link keeps its address, leaves account defaults alone, and governs what the public sees", async () => {
  const { app, clock, user, scan, json } = await setup();
  const a = await user("g-a");
  await a.request("/api/me/profile", { method: "PATCH", body: { displayName: "Pat Example" } });
  const s = await scan(a);
  const made = await json(await a.request(`/api/scans/${s.id}/shares`, { method: "POST", body: { hours: 24, screenshot: true, showName: true } }));
  const view = async () => (await json(await client(app.base).request("/api/shared", { method: "POST", body: { id: made.id } }))).share;
  const first = await view();
  assert.equal(first.sharedBy, "Pat Example");
  assert.ok(first.screenshot);
  const defaults = app.db.prepare("SELECT share_hours, history_days, prefs FROM users LIMIT 1").get();

  const res = await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { screenshot: false, showName: false, hours: 48 } });
  assert.equal(res.status, 200);
  const done = await json(res);
  assert.equal(done.url, made.url, "same address");
  assert.equal(done.expiresAt, clock.now + 48 * HOUR);
  const second = await view();
  assert.equal(second.sharedBy, null);
  assert.equal(second.screenshot, null, "the image is gone from the public response");
  assert.equal(second.expiresAt, done.expiresAt);
  assert.deepEqual(app.db.prepare("SELECT share_hours, history_days, prefs FROM users LIMIT 1").get(), defaults, "account defaults untouched");

  await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { screenshot: true, showName: true } });
  const third = await view();
  assert.equal(third.sharedBy, "Pat Example");
  assert.ok(third.screenshot);
  assert.equal(third.expiresAt, done.expiresAt, "unsent fields keep their value");
  await app.close();
});

test("a link's lifetime can be changed but never past the scan's own deletion", async () => {
  const { app, user, scan, json } = await setup();
  const a = await user("g-a");
  await a.request("/api/me/settings", { method: "PATCH", body: { historyDays: 2 } });
  const s = await scan(a);
  const made = await json(await a.request(`/api/scans/${s.id}/shares`, { method: "POST", body: { hours: 1 } }));
  const done = await json(await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { hours: 720 } }));
  assert.equal(done.clamped, true);
  assert.equal(done.expiresAt, s.expiresAt);
  for (const body of [{ hours: 0 }, { hours: 721 }, { hours: 1.5 }, { screenshot: "yes" }, { showName: 1 }]) {
    assert.equal((await a.request(`/api/shares/${made.id}`, { method: "PATCH", body })).status, 400, JSON.stringify(body));
  }
  await app.close();
});

test("only the owner edits a link, and a stopped or expired link can't be edited", async () => {
  const { app, clock, user, scan, json } = await setup();
  const a = await user("g-a");
  const b = await user("g-b");
  const s = await scan(a);
  const made = await json(await a.request(`/api/scans/${s.id}/shares`, { method: "POST", body: { hours: 1 } }));
  assert.equal((await b.request(`/api/shares/${made.id}`, { method: "PATCH", body: { hours: 5 } })).status, 404);
  assert.equal((await client(app.base).request(`/api/shares/${made.id}`, { method: "PATCH", body: { hours: 5 } })).status, 401);
  await a.request(`/api/shares/${made.id}/revoke`, { method: "POST", body: {} });
  assert.equal((await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { hours: 5 } })).status, 409);
  const second = await json(await a.request(`/api/scans/${s.id}/shares`, { method: "POST", body: { hours: 1 } }));
  clock.now += 2 * HOUR;
  assert.equal((await a.request(`/api/shares/${second.id}`, { method: "PATCH", body: { hours: 5 } })).status, 409);
  await app.close();
});

test("the share list says what each link includes and when its scan goes", async () => {
  const { app, user, scan, json } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  await a.request(`/api/scans/${s.id}/shares`, { method: "POST", body: { screenshot: false } });
  const [row] = await json(await a.request("/api/shares"));
  assert.equal(row.screenshot, false);
  assert.equal(row.showName, false);
  assert.equal(row.screenshotAvailable, true);
  assert.equal(row.scanExpiresAt, s.expiresAt);
  await app.close();
});
