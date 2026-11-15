// Sign-in against a LOCAL FAKE provider (test/helpers/fakeProvider.js), not
// Google or GitHub. Real providers need registered apps and can't run in CI.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPair } from "jose";
import { openDb } from "../src/db/db.js";
import { SESSION_IDLE_MS } from "../src/store/accounts.js";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { client, signIn, startApp } from "./helpers/harness.js";

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

const me = async (browser) => (await (await browser.request("/api/me")).json()).user;

test("Google sign-in creates an account, signs back into it, and never merges by email", async () => {
  const app = await startApp({ fake });
  const a = client(app.base);
  assert.equal(await signIn(a, fake, "google", { sub: "g-1", email: "same@example.com" }), "/?signin=ok");
  const first = await me(a);
  assert.equal(first.identities[0].provider, "google");
  assert.equal(first.identities[0].label, "same@example.com");

  const again = client(app.base);
  await signIn(again, fake, "google", { sub: "g-1", email: "same@example.com" });
  assert.equal((await me(again)).id, first.id);

  // Same email, different Google account: a different Sluicify account.
  const other = client(app.base);
  await signIn(other, fake, "google", { sub: "g-2", email: "same@example.com" });
  assert.notEqual((await me(other)).id, first.id);
  await app.close();
});

test("GitHub sign-in uses the numeric user id and keeps no provider token", async () => {
  const app = await startApp({ fake });
  const b = client(app.base);
  assert.equal(await signIn(b, fake, "github", { githubUser: { id: 42, login: "octo" } }), "/?signin=ok");
  const user = await me(b);
  assert.deepEqual(
    user.identities.map((i) => [i.provider, i.label]),
    [["github", "octo"]],
  );
  const row = app.db.prepare("SELECT provider_user_id FROM identities").get();
  assert.equal(row.provider_user_id, "42");
  const columns = app.db.prepare("SELECT group_concat(name) c FROM pragma_table_info('identities')").get().c;
  assert.doesNotMatch(columns, /token/);
  await app.close();
});

test("the callback refuses a missing flow cookie, a wrong or reused state, and tampered ID tokens", async () => {
  const app = await startApp({ fake });

  // No flow cookie: someone else's callback link opened in this browser.
  const victim = client(app.base);
  const attacker = client(app.base);
  const start = await attacker.request("/auth/google/start");
  const back = fake.approve(start.headers.get("location"));
  assert.equal((await victim.request(back.pathname + back.search)).headers.get("location"), "/?signin=failed");

  // Wrong state.
  const c = client(app.base);
  const s2 = await c.request("/auth/google/start");
  const b2 = fake.approve(s2.headers.get("location"));
  b2.searchParams.set("state", "forged");
  assert.equal((await c.request(b2.pathname + b2.search)).headers.get("location"), "/?signin=failed");

  // Replay: a flow works once.
  const d = client(app.base);
  const s3 = await d.request("/auth/google/start");
  const flowCookie = d.jar.get("__Host-sluicify_flow");
  const b3 = fake.approve(s3.headers.get("location"));
  assert.equal((await d.request(b3.pathname + b3.search)).headers.get("location"), "/?signin=ok");
  d.jar.set("__Host-sluicify_flow", flowCookie);
  assert.equal((await d.request(b3.pathname + b3.search)).headers.get("location"), "/?signin=failed");

  // ID tokens with the wrong nonce, issuer or audience.
  for (const tamper of [{ nonce: "other" }, { iss: "https://evil.example" }, { aud: "someone-else" }]) {
    Object.assign(fake.overrides, tamper);
    const e = client(app.base);
    assert.equal(await signIn(e, fake), "/?signin=failed", JSON.stringify(tamper));
    assert.equal(await me(e), null);
    for (const k of Object.keys(tamper)) delete fake.overrides[k];
  }

  // Signed with a key that isn't the provider's.
  fake.overrides.signWith = (await generateKeyPair("RS256")).privateKey;
  assert.equal(await signIn(client(app.base), fake), "/?signin=failed");
  delete fake.overrides.signWith;

  // A denied consent screen.
  assert.equal(
    (await client(app.base).request("/auth/google/callback?error=access_denied")).headers.get("location"),
    "/?signin=cancelled",
  );
  await app.close();
});

test("a sign-in flow expires after 10 minutes", async () => {
  const clock = { now: Date.now() };
  const app = await startApp({ fake, clock });
  const c = client(app.base);
  const start = await c.request("/auth/google/start");
  const back = fake.approve(start.headers.get("location"));
  clock.now += 10 * 60 * 1000 + 1;
  assert.equal((await c.request(back.pathname + back.search)).headers.get("location"), "/?signin=failed");
  await app.close();
});

test("cookies are HttpOnly, Secure, SameSite=Lax and __Host- prefixed", async () => {
  const app = await startApp({ fake });
  const c = client(app.base);
  const start = await c.request("/auth/google/start");
  const back = fake.approve(start.headers.get("location"));
  const done = await fetch(new URL(back.pathname + back.search, app.base), {
    redirect: "manual",
    headers: { cookie: `__Host-sluicify_flow=${c.jar.get("__Host-sluicify_flow")}` },
  });
  const session = done.headers.getSetCookie().find((l) => l.startsWith("__Host-sluicify_session="));
  assert.match(session, /HttpOnly/);
  assert.match(session, /Secure/);
  assert.match(session, /SameSite=Lax/);
  assert.match(session, /Path=\//);
  assert.doesNotMatch(session, /Domain=/i);
  await app.close();
});

test("sessions survive a restart, rotate at sign-in, expire when idle, and end at sign-out", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "sluicify-")), "sluicify.db");
  const clock = { now: Date.now() };
  let app = await startApp({ fake, db: openDb(file), clock });
  const c = client(app.base);
  await signIn(c, fake);
  const before = c.jar.get("__Host-sluicify_session");
  await signIn(c, fake); // signing in again issues a new session and drops the old one
  assert.notEqual(c.jar.get("__Host-sluicify_session"), before);
  assert.equal(app.db.prepare("SELECT count(*) n FROM sessions").get().n, 1);
  await app.close();
  app.db.close();

  // Restart on the same database file: still signed in.
  app = await startApp({ fake, db: openDb(file), clock });
  const c2 = client(app.base);
  for (const [k, v] of c.jar) c2.jar.set(k, v);
  assert.ok(await me(c2));

  clock.now += SESSION_IDLE_MS + 1;
  assert.equal(await me(c2), null, "idle session expired");
  clock.now -= SESSION_IDLE_MS + 1;

  assert.ok(await me(c2));
  assert.equal((await c2.request("/auth/logout", { method: "POST", body: {} })).status, 204);
  assert.equal(await me(c2), null);
  assert.equal(app.db.prepare("SELECT count(*) n FROM sessions").get().n, 0);
  await app.close();
});

test("linking: a second provider joins the account; an identity owned elsewhere is refused; the last one can't be removed", async () => {
  const app = await startApp({ fake });
  const a = client(app.base);
  await signIn(a, fake, "google", { sub: "g-a" });
  assert.equal(await signIn(a, fake, "github", { githubUser: { id: 7, login: "a-gh" } }, "link"), "/settings/security?link=ok");
  const user = await me(a);
  assert.deepEqual(user.identities.map((i) => i.provider).sort(), ["github", "google"]);

  // B already owns GitHub user 8; A can't take it.
  const b = client(app.base);
  await signIn(b, fake, "github", { githubUser: { id: 8, login: "b-gh" } });
  const c = client(app.base);
  await signIn(c, fake, "google", { sub: "g-c" });
  assert.equal(await signIn(c, fake, "github", { githubUser: { id: 8, login: "b-gh" } }, "link"), "/settings/security?link=taken");
  assert.equal((await me(c)).identities.length, 1);

  // Linking needs a signed-in session.
  assert.equal((await client(app.base).request("/auth/github/start?purpose=link")).headers.get("location"), "/?signin=failed");

  assert.equal((await a.request("/api/me/identities/github", { method: "DELETE", body: {} })).status, 204);
  assert.equal((await a.request("/api/me/identities/google", { method: "DELETE", body: {} })).status, 409);
  await app.close();
});

test("signed-in writes need our own Origin and JSON (CSRF)", async () => {
  const app = await startApp({ fake });
  const a = client(app.base);
  await signIn(a, fake);
  assert.equal((await a.request("/api/me", { method: "DELETE", body: { confirm: "delete" }, origin: null })).status, 403);
  assert.equal(
    (await a.request("/api/me", { method: "DELETE", body: { confirm: "delete" }, origin: "https://evil.example" })).status,
    403,
  );
  assert.equal(
    (await a.request("/api/me", { method: "DELETE", origin: app.base, headers: { "content-type": "text/plain" } })).status,
    403,
  );
  assert.ok(await me(a), "still there");
  await app.close();
});

test("deleting an account removes its sign-ins and sessions at once", async () => {
  const app = await startApp({ fake });
  const a = client(app.base);
  await signIn(a, fake, "google", { sub: "g-del" });
  assert.equal((await a.request("/api/me", { method: "DELETE", body: {} })).status, 400, "needs confirmation");
  assert.equal((await a.request("/api/me", { method: "DELETE", body: { confirm: "delete" } })).status, 204);
  assert.equal(await me(a), null);
  for (const table of ["users", "identities", "sessions"]) {
    assert.equal(app.db.prepare(`SELECT count(*) n FROM ${table}`).get().n, 0, table);
  }
  // Signing in with the same Google account starts a brand-new account.
  await signIn(a, fake, "google", { sub: "g-del" });
  assert.ok(await me(a));
  await app.close();
});

test("sign-in is rate limited and unavailable without PUBLIC_URL", async () => {
  const app = await startApp({ fake });
  const c = client(app.base);
  let last;
  for (let i = 0; i < 21; i++) last = await c.request("/auth/google/start");
  assert.equal(last.status, 429);
  await app.close();

  const bare = await startApp({ fake, config: { publicUrl: null } });
  assert.equal((await client(bare.base).request("/auth/google/start")).headers.get("location"), "/?signin=unavailable");
  assert.deepEqual((await (await client(bare.base).request("/api/me")).json()).signIn.available, []);
  await bare.close();
});
