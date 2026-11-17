import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, startApp } from "./helpers/harness.js";

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

test("unknown API paths answer with JSON, unknown pages with a 404", async () => {
  const app = await startApp({ fake, scanner: fakeScanner() });
  const b = client(app.base);
  const api = await b.request("/api/does-not-exist");
  assert.equal(api.status, 404);
  assert.deepEqual(await api.json(), { error: "Not found" });
  const auth = await b.request("/auth/nope/nothing");
  assert.equal(auth.status, 404);
  const page = await b.request("/does-not-exist");
  assert.equal(page.status, 404);
  await app.close();
});
