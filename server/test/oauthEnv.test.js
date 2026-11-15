import { test } from "node:test";
import assert from "node:assert/strict";

// config.js reads the environment once at import, so each case imports a fresh copy.
async function load(env) {
  Object.assign(process.env, env);
  const mod = await import(`../src/config.js?${Math.random()}`);
  for (const k of Object.keys(env)) delete process.env[k];
  return mod.config;
}
const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");

test("a Google app can be given as one base64url JSON value", async () => {
  const config = await load({
    SLUICIFY_GOOGLE_OAUTH: encode({ web: { client_id: "gid", client_secret: "gsecret", redirect_uris: ["http://localhost:3000/auth/google/callback"] } }),
  });
  assert.deepEqual([config.google.clientId, config.google.clientSecret], ["gid", "gsecret"]);
});

test("a GitHub app can be given as { client_id, client_secret }", async () => {
  const config = await load({ SLUICIFY_GITHUB_OAUTH: encode({ client_id: "hid", client_secret: "hsecret" }) });
  assert.deepEqual([config.github.clientId, config.github.clientSecret], ["hid", "hsecret"]);
});

test("separate variables win, and unreadable values are ignored without leaking them", async () => {
  const config = await load({
    GOOGLE_CLIENT_ID: "explicit",
    SLUICIFY_GOOGLE_OAUTH: encode({ web: { client_id: "gid", client_secret: "gsecret" } }),
  });
  assert.deepEqual([config.google.clientId, config.google.clientSecret], ["explicit", "gsecret"]);

  const logged = [];
  const original = console.error;
  console.error = (...a) => logged.push(a.join(" "));
  const bad = await load({ SLUICIFY_GITHUB_OAUTH: "not-json-SECRETVALUE" });
  console.error = original;
  assert.equal(bad.github.clientId, undefined);
  assert.ok(logged.length === 1 && !logged[0].includes("SECRETVALUE"));
});
