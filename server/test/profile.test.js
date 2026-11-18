import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cleanName } from "../src/store/profile.js";
import { cleanup } from "../src/db/maintenance.js";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const URL1 = "https://93.184.215.14/page";

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

async function setup() {
  const clock = { now: Date.UTC(2026, 10, 16, 12) };
  const app = await startApp({ fake, clock, scanner: fakeScanner(), config: { dailyUserScanLimit: 1000 } });
  const user = async (sub) => {
    const b = client(app.base);
    await signIn(b, fake, "google", { sub });
    return b;
  };
  const me = async (b) => (await (await b.request("/api/me")).json()).user;
  return { app, clock, user, me };
}

test("display names: sensible names pass; addresses, @, invisible characters and impersonation don't", () => {
  for (const ok of ["Keegan", "Anne-Marie O'Neil", "李小龙", "J.R. Smith", "Zoë", "  spaced   out  "]) {
    assert.ok(cleanName(ok), ok);
  }
  assert.equal(cleanName("  spaced   out  "), "spaced out");
  assert.equal(cleanName(""), null, "clearing is allowed");
  const bad = [
    "a", "x".repeat(41), "evil.com", "me@example.com", "https://x", "Google Security", "Sluicify Support",
    "ad​min", "Bob‮evil", "<script>", "name/slash", "🦊 fox", 42,
  ];
  for (const b of bad) assert.throws(() => cleanName(b), /./, String(b));
});

test("a display name is set, changed, cleared and shown instead of the email", async () => {
  const { app, user, me } = await setup();
  const a = await user("g-a");
  assert.equal((await me(a)).displayName, null);
  const set = (displayName) => a.request("/api/me/profile", { method: "PATCH", body: { displayName } });
  assert.equal((await set("Keegan")).status, 200);
  assert.equal((await me(a)).displayName, "Keegan");
  assert.equal((await set("admin")).status, 400);
  assert.equal((await me(a)).displayName, "Keegan", "a refused name changes nothing");
  assert.equal((await set(null)).status, 200);
  assert.equal((await me(a)).displayName, null);
  await app.close();
});

test("preferences: defaults, validated changes, unknown keys refused", async () => {
  const { app, user, me } = await setup();
  const a = await user("g-a");
  assert.equal((await me(a)).prefs.narrator, true);
  const patch = (body) => a.request("/api/me/prefs", { method: "PATCH", body });
  assert.equal((await patch({ narrator: false, density: "compact" })).status, 200);
  const prefs = (await me(a)).prefs;
  assert.equal(prefs.narrator, false);
  assert.equal(prefs.density, "compact");
  for (const badPatch of [{ density: "huge" }, { narratorVolume: 2 }, { theme: "pink" }, {}]) {
    assert.equal((await patch(badPatch)).status, 400, JSON.stringify(badPatch));
  }
  await app.close();
});

test("onboarding: shown once, saved per screen, finished or skipped, and part of the export", async () => {
  const { app, user, me } = await setup();
  const a = await user("g-a");
  assert.equal((await me(a)).onboarding.needed, true);
  const save = (body) => a.request("/api/me/onboarding", { method: "PUT", body });
  assert.equal((await save({ foundVia: "friend" })).status, 200);
  assert.equal((await save({ purpose: "debug", purposeOther: null })).status, 200);
  for (const badBody of [{ foundVia: "tv" }, { purpose: "x" }, { foundOther: "a".repeat(101) }, { done: "later" }, { tour: { chapter: "../x" } }]) {
    assert.equal((await save(badBody)).status, 400, JSON.stringify(badBody));
  }
  assert.equal((await me(a)).onboarding.needed, true, "still pending until finished or skipped");
  await save({ done: "skipped", tour: { chapter: "verdict" } });
  const done = (await me(a)).onboarding;
  assert.equal(done.needed, false);
  assert.deepEqual([done.foundVia, done.purpose, done.tour.chapter], ["friend", "debug", "verdict"]);

  // Signing in again doesn't bring it back.
  await signIn(a, fake, "google", { sub: "g-a" });
  assert.equal((await me(a)).onboarding.needed, false);

  const exported = await (await a.request("/api/me/export")).json();
  assert.equal(exported.account.welcomeAnswers.foundVia, "friend");
  assert.equal(exported.account.preferences.narrator, true);
  await app.close();
});

test("delete preview shows the person's own numbers", async () => {
  const { app, user } = await setup();
  const a = await user("g-a");
  const scan = await (await a.request("/api/scan", { method: "POST", body: { url: URL1 } })).json();
  await a.request(`/api/scans/${scan.id}/shares`, { method: "POST", body: {} });
  const preview = await (await a.request("/api/me/delete-preview")).json();
  assert.deepEqual(
    { scans: preview.scans, liveShares: preview.liveShares, signIns: preview.signIns, recent: preview.recentSignIn },
    { scans: 1, liveShares: 1, signIns: 1, recent: true },
  );
  await app.close();
});

test("deleting needs a sign-in in the last 10 minutes", async () => {
  const { app, clock, user, me } = await setup();
  const a = await user("g-a");
  clock.now += 10 * MIN;
  const res = await a.request("/api/me", { method: "DELETE", body: { confirm: "delete" } });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reauth, true);
  assert.ok(await me(a), "nothing deleted");
  await signIn(a, fake, "google", { sub: "g-a" }); // signing in again makes it recent
  assert.equal((await a.request("/api/me", { method: "DELETE", body: { confirm: "delete" } })).status, 204);
  assert.equal(app.db.prepare("SELECT count(*) n FROM users").get().n, 0);
  await app.close();
});

test("recoverable deletion: stops everything at once, signing in within 7 days restores it, after that it's purged", async () => {
  const { app, clock, user, me } = await setup();
  const a = await user("g-a");
  const scan = await (await a.request("/api/scan", { method: "POST", body: { url: URL1 } })).json();
  const link = await (await a.request(`/api/scans/${scan.id}/shares`, { method: "POST", body: {} })).json();
  assert.equal((await a.request("/api/me", { method: "DELETE", body: { confirm: "delete", recoverable: true } })).status, 204);

  assert.equal(await me(a), null, "signed out everywhere");
  assert.equal((await client(app.base).request("/api/shared", { method: "POST", body: { id: link.id } })).status, 410, "links off at once");
  assert.equal(app.db.prepare("SELECT snapshot FROM shares").get().snapshot, null, "public copy wiped");

  // Back within the window: restored, scans there, the link stays off.
  clock.now += 6 * DAY;
  assert.equal(await signIn(a, fake, "google", { sub: "g-a" }), "/?signin=restored");
  assert.ok(await me(a));
  assert.equal((await a.request(`/api/scans/${scan.id}`)).status, 200);
  assert.equal((await client(app.base).request("/api/shared", { method: "POST", body: { id: link.id } })).status, 410);

  // Delete again, then let the window pass: purged by cleanup.
  await a.request("/api/me", { method: "DELETE", body: { confirm: "delete", recoverable: true } });
  clock.now += 7 * DAY;
  assert.equal(cleanup(app.db, clock.now).accounts, 1);
  for (const table of ["users", "identities", "scans", "shares", "onboarding"]) {
    assert.equal(app.db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 0, table);
  }
  await app.close();
});

test("a share shows the owner's name only when asked, frozen at creation", async () => {
  const { app, user } = await setup();
  const a = await user("g-a");
  await a.request("/api/me/profile", { method: "PATCH", body: { displayName: "Keegan" } });
  const scan = await (await a.request("/api/scan", { method: "POST", body: { url: URL1 } })).json();
  const make = async (body) => (await a.request(`/api/scans/${scan.id}/shares`, { method: "POST", body })).json();
  const view = async (id) => (await (await client(app.base).request("/api/shared", { method: "POST", body: { id } })).json()).share;

  const anonymous = await make({});
  const named = await make({ showName: true });
  assert.equal((await view(anonymous.id)).sharedBy, null);
  assert.equal((await view(named.id)).sharedBy, "Keegan");

  await a.request("/api/me/profile", { method: "PATCH", body: { displayName: "Someone Else" } });
  assert.equal((await view(named.id)).sharedBy, "Keegan", "renaming doesn't change existing links");
  assert.equal((await a.request(`/api/scans/${scan.id}/shares`, { method: "POST", body: { showName: "yes" } })).status, 400);
  await app.close();
});

test("after sign-in, only our own allowlisted pages can be the destination", async () => {
  const { app } = await setup();
  const go = async (then) => {
    const b = client(app.base);
    const start = await b.request(`/auth/google/start?then=${encodeURIComponent(then)}`);
    const back = fake.approve(start.headers.get("location"), { sub: "g-r" });
    return (await b.request(back.pathname + back.search)).headers.get("location");
  };
  assert.equal(await go("/settings/delete"), "/settings/delete");
  for (const evil of ["//evil.example", "https://evil.example", "/\\evil.example", "/settings/../../x", "javascript:alert(1)"]) {
    assert.equal(await go(evil), "/?signin=ok", evil);
  }
  await app.close();
});

test("the delete preview carries the server's recovery date, and /api/me names the origin sign-in is set up for", async () => {
  const { app, clock, user } = await setup();
  const a = await user("g-a");
  const preview = await (await a.request("/api/me/delete-preview")).json();
  assert.equal(preview.recoveryDays, 7);
  assert.equal(preview.recoverUntil, clock.now + 7 * DAY);
  const me = await (await a.request("/api/me")).json();
  assert.equal(typeof me.signIn.origin, "string", "the page can tell when it was opened on a different address");
  await app.close();
});

test("a session that has ended is a 401 (not the recent-sign-in 403), so the page can drop the stale signed-in state", async () => {
  const { app, clock, user } = await setup();
  const a = await user("g-a");
  assert.equal((await a.request("/api/me/delete-preview")).status, 200);
  clock.now += 40 * DAY; // past the absolute session lifetime
  assert.equal((await a.request("/api/me/delete-preview")).status, 401);
  assert.equal((await (await a.request("/api/me")).json()).user, null);
  await app.close();
});
