import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cleanup } from "../src/db/maintenance.js";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const URL1 = "https://93.184.215.14/page?token=SECRET-QUERY";

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

async function setup(config = {}) {
  const scanner = fakeScanner();
  const clock = { now: Date.UTC(2026, 10, 15, 12) };
  const app = await startApp({ fake, scanner, clock, config: { dailyUserScanLimit: 1000, ...config } });
  const user = async (sub) => {
    const b = client(app.base);
    await signIn(b, fake, "google", { sub });
    return b;
  };
  const scan = async (b, rescan) => (await b.request("/api/scan", { method: "POST", body: { url: URL1, rescan } })).json();
  const share = async (b, id, body = {}) => b.request(`/api/scans/${id}/shares`, { method: "POST", body });
  const view = async (id, viewer = client(app.base)) => viewer.request("/api/shared", { method: "POST", body: { id } });
  return { app, scanner, clock, user, scan, share, view };
}

test("a share link opens in a fresh browser without signing in, without scanning, and isn't indexed or cached", async () => {
  const { app, scanner, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const made = await (await share(a, s.id)).json();
  assert.match(made.url, new RegExp(`^${app.base}/s#[A-Za-z0-9_-]{22}$`));
  assert.equal(made.expiresAt, s.capturedAt + 7 * DAY, "7 days by default (created at capture time here)");

  const res = await view(made.id); // a brand-new client: no cookies at all
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  const { share: shown } = await res.json();
  assert.equal(shown.capturedAt, s.capturedAt);
  assert.equal(shown.expiresAt, made.expiresAt);
  assert.equal(scanner.calls, 1, "viewing never scans");

  const page = await fetch(`${app.base}/s`);
  assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(page.headers.get("cache-control"), "no-store");
  await app.close();
});

test("a share is a frozen copy: rescanning doesn't change it", async () => {
  const { app, clock, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const made = await (await share(a, s.id)).json();
  clock.now += HOUR;
  await scan(a, true);
  const { share: shown } = await (await view(made.id)).json();
  assert.equal(shown.capturedAt, s.capturedAt);
  await app.close();
});

test("the public copy has no cookies, headers, query strings or secrets", async () => {
  const { app, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const made = await (await share(a, s.id)).json();
  const body = await (await view(made.id)).text();
  for (const leak of ["SECRET", "sid", "referer", "authorization", "x-custom-auth", "[redacted]", s.id]) {
    assert.ok(!body.includes(leak), leak);
  }
  const { share: shown } = JSON.parse(body);
  const api = shown.requests.find((r) => r.url.endsWith("/api/me"));
  assert.deepEqual(api.params, ["token", "page"], "parameter names are shared, values never");
  assert.deepEqual(api.headers, { accept: "application/json" });
  assert.ok(body.includes("/images/:redacted/photo.jpg"), "token-like path segment hidden");
  await app.close();
});

test("a share never outlives its scan: the expiry is clamped, and says so", async () => {
  const { app, clock, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  clock.now += 28 * DAY;
  await signIn(a, fake, "google", { sub: "g-a" });
  const made = await (await share(a, s.id, { hours: 168 })).json();
  assert.equal(made.expiresAt, s.expiresAt);
  assert.equal(made.clamped, true);
  clock.now = s.expiresAt;
  assert.equal((await view(made.id)).status, 410);
  await app.close();
});

test("expired links fail at once; after cleanup they still say expired until the scan itself goes", async () => {
  const { app, clock, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const made = await (await share(a, s.id, { hours: 1 })).json();
  clock.now = made.expiresAt - 1;
  assert.equal((await view(made.id)).status, 200);
  clock.now = made.expiresAt;
  const res = await view(made.id);
  assert.equal(res.status, 410);
  assert.deepEqual(await res.json(), { status: "expired" });
  cleanup(app.db, clock.now);
  assert.equal(app.db.prepare("SELECT snapshot FROM shares").get().snapshot, null, "public copy wiped");
  assert.equal((await view(made.id)).status, 410);
  await app.close();
});

test("revoking works immediately and wipes the public copy", async () => {
  const { app, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const made = await (await share(a, s.id)).json();
  assert.equal((await a.request(`/api/shares/${made.id}/revoke`, { method: "POST", body: {} })).status, 204);
  const res = await view(made.id);
  assert.equal(res.status, 410);
  assert.deepEqual(await res.json(), { status: "revoked" });
  const row = app.db.prepare("SELECT snapshot, screenshot FROM shares").get();
  assert.deepEqual({ ...row }, { snapshot: null, screenshot: null });
  const list = await (await a.request("/api/shares")).json();
  assert.equal(list[0].status, "revoked");
  await app.close();
});

test("only the owner can manage a share or share a scan", async () => {
  const { app, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const b = await user("g-b");
  const s = await scan(a);
  const made = await (await share(a, s.id)).json();

  assert.equal((await share(b, s.id)).status, 404);
  assert.equal((await b.request(`/api/shares/${made.id}/revoke`, { method: "POST", body: {} })).status, 404);
  assert.equal((await b.request(`/api/shares/${made.id}`, { method: "DELETE", body: {} })).status, 404);
  assert.equal((await b.request(`/api/shares/${made.id}`, { method: "PATCH", body: { expiresAt: Date.now() + HOUR } })).status, 400);
  assert.deepEqual(await (await b.request("/api/shares")).json(), []);
  assert.equal((await share(client(app.base), s.id)).status, 401);
  assert.equal((await a.request(`/api/scans/${s.id}/shares`, { method: "POST", body: {}, origin: null })).status, 403, "CSRF");
  assert.equal((await view(made.id)).status, 200, "untouched");
  await app.close();
});

test("an owner can shorten a link but never lengthen it", async () => {
  const { app, clock, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const made = await (await share(a, s.id)).json();
  const patch = (expiresAt) => a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { expiresAt } });
  assert.equal((await patch(made.expiresAt + HOUR)).status, 400, "later");
  assert.equal((await patch(clock.now - 1)).status, 400, "in the past");
  assert.equal((await patch(clock.now + HOUR)).status, 204);
  clock.now += HOUR;
  assert.equal((await view(made.id)).status, 410);
  await app.close();
});

test("deleting the scan, shortening history or deleting the account kills its links at once", async () => {
  const { app, clock, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s1 = await scan(a);
  const l1 = await (await share(a, s1.id)).json();
  await a.request(`/api/scans/${s1.id}`, { method: "DELETE", body: {} });
  assert.equal((await view(l1.id)).status, 404);

  const s2 = await scan(a, true);
  const l2 = await (await share(a, s2.id)).json();
  clock.now += 2 * DAY;
  await signIn(a, fake, "google", { sub: "g-a" });
  await a.request("/api/me/settings", { method: "PATCH", body: { historyDays: 1 } });
  assert.equal((await view(l2.id)).status, 410, "scan now past its shorter deadline");

  await a.request("/api/me/settings", { method: "PATCH", body: { historyDays: 30 } });
  assert.equal((await view(l2.id)).status, 410, "lengthening doesn't revive it");

  const s3 = await scan(a, true);
  const l3 = await (await share(a, s3.id)).json();
  await a.request("/api/me", { method: "DELETE", body: { confirm: "delete" } });
  assert.equal((await view(l3.id)).status, 404);
  assert.equal(app.db.prepare("SELECT count(*) n FROM shares").get().n, 0);
  await app.close();
});

test("share ids are 128-bit random and malformed ids are refused", async () => {
  const { app, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  const ids = new Set();
  for (let i = 0; i < 10; i++) ids.add((await (await share(a, s.id)).json()).id);
  assert.equal(ids.size, 10);
  for (const id of ids) assert.equal(Buffer.from(id, "base64url").length, 16);
  for (const bad of ["", "short", "../../etc/passwd", "x".repeat(23), 42]) {
    const res = await client(app.base).request("/api/shared", { method: "POST", body: { id: bad } });
    assert.equal(res.status, 400, String(bad));
  }
  assert.equal((await view("A".repeat(22))).status, 404);
  await app.close();
});

test("share creation and share reads are rate limited", async () => {
  const { app, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  let last;
  for (let i = 0; i < 21; i++) last = await share(a, s.id, { hours: 1 });
  assert.equal(last.status, 429);
  const viewer = client(app.base);
  for (let i = 0; i < 61; i++) last = await view("A".repeat(22), viewer);
  assert.equal(last.status, 429);
  await app.close();
});

test("without PUBLIC_URL, signed-in changes (sharing included) are refused", async () => {
  const { app, user, scan, share } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  await app.close();
  // Same database, restarted without a public origin.
  const bare = await startApp({ db: app.db, config: { publicUrl: null }, scanner: fakeScanner(), clock: app.clock });
  const b = client(bare.base);
  for (const [k, v] of a.jar) b.jar.set(k, v);
  // No trusted origin to compare against, so the same-origin check refuses
  // every signed-in change before the share route (which would answer 503).
  assert.equal((await share(b, s.id)).status, 403);
  await bare.close();
});

test("a link can carry a private name that never reaches the public copy, and renaming changes nothing else", async () => {
  const { app, user, scan, share, view } = await setup();
  const a = await user("g-a");
  const b = await user("g-b");
  const s = await scan(a);
  const made = await (await share(a, s.id, { name: "  For   security review " })).json();
  const mine = () => a.request("/api/shares").then((r) => r.json());
  assert.equal((await mine())[0].name, "For security review", "trimmed and kept after reload");

  const publicBody = await (await view(made.id)).text();
  assert.ok(!publicBody.includes("security review"), "the private name is not in the public response");
  assert.ok(!app.db.prepare("SELECT snapshot FROM shares WHERE id = ?").get(made.id).snapshot.includes("security review"));

  // Rename: settings, address and visibility stay exactly as they were.
  const before = app.db.prepare("SELECT expires_at, snapshot, screenshot FROM shares WHERE id = ?").get(made.id);
  assert.equal((await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { name: "Board copy" } })).status, 200);
  assert.deepEqual(app.db.prepare("SELECT expires_at, snapshot, screenshot FROM shares WHERE id = ?").get(made.id), before);
  assert.equal((await mine())[0].name, "Board copy");
  await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { name: "   " } });
  assert.equal((await mine())[0].name, null, "blank clears it, so the scan's name or domain shows");

  // Owner only, and validated.
  assert.equal((await b.request(`/api/shares/${made.id}`, { method: "PATCH", body: { name: "Mine now" } })).status, 404);
  assert.equal((await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { name: "x".repeat(81) } })).status, 400);
  assert.equal((await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { name: "bad\u0000" } })).status, 400);
  assert.equal((await share(a, s.id, { name: 7 })).status, 400);
  assert.equal((await share(a, s.id, { name: "<b>x</b>" })).status, 201, "stored as text; the page escapes it");

  // An ended link can still be named.
  await a.request(`/api/shares/${made.id}/revoke`, { method: "POST", body: {} });
  assert.equal((await a.request(`/api/shares/${made.id}`, { method: "PATCH", body: { name: "Old one" } })).status, 200);
  assert.equal((await view(made.id)).status, 410);
  await app.close();
});

test("the link list reports the source scan's group, so moving the scan moves its links", async () => {
  const { app, user, scan, share } = await setup();
  const a = await user("g-a");
  const s = await scan(a);
  await share(a, s.id);
  const list = () => a.request("/api/shares").then((r) => r.json());
  assert.equal((await list())[0].scanGroupId, null);
  const g = await (await a.request("/api/scan-groups", { method: "POST", body: { name: "Work" } })).json();
  await a.request(`/api/scans/${s.id}`, { method: "PATCH", body: { groupId: g.id } });
  assert.equal((await list())[0].scanGroupId, g.id);
  assert.deepEqual(await (await a.request("/api/scan-groups")).json(), [{ id: g.id, name: "Work" }]);
  await app.close();
});
