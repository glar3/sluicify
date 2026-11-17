import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, signIn, startApp } from "./helpers/harness.js";

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

const MIN = 60 * 1000;

test("linking or removing a sign-in method needs a sign-in from the last 10 minutes", async () => {
  const clock = { now: Date.UTC(2026, 10, 17, 12) };
  const app = await startApp({ fake, scanner: fakeScanner(), clock, config: { dailyUserScanLimit: 1000 } });
  const b = client(app.base);
  await signIn(b, fake, "google", { sub: "recent-1" });

  // Right after signing in, both are allowed.
  const fresh = await b.request("/auth/github/start?purpose=link", { redirect: "manual" });
  assert.notEqual(fresh.headers.get("location"), "/settings/security?link=recent");

  clock.now += 11 * MIN;
  const stale = await b.request("/auth/github/start?purpose=link", { redirect: "manual" });
  assert.equal(stale.status, 303);
  assert.equal(stale.headers.get("location"), "/settings/security?link=recent");

  const unlink = await b.request("/api/me/identities/google", { method: "DELETE", body: {} });
  assert.equal(unlink.status, 403);
  assert.equal((await unlink.json()).reauth, true);
  await app.close();
});
