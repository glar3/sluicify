import { test } from "node:test";
import assert from "node:assert/strict";

// config.js reads the environment once at import, so each case imports a fresh copy.
async function load(env) {
  Object.assign(process.env, env);
  const mod = await import(`../src/config.js?${Math.random()}`);
  for (const k of Object.keys(env)) delete process.env[k];
  return mod;
}

test("valid public settings are used; the user agent points at /about", async () => {
  const { config, userAgent } = await load({ PUBLIC_URL: "https://sluicify.example/", CONTACT_EMAIL: "hello@sluicify.example" });
  assert.equal(config.publicUrl, "https://sluicify.example");
  assert.equal(config.contactEmail, "hello@sluicify.example");
  assert.equal(userAgent, "Sluicify/0.1 (+https://sluicify.example/about)");
});

test("missing or invalid public settings are ignored, never published", async () => {
  const { config, userAgent } = await load({ PUBLIC_URL: "javascript:alert(1)", CONTACT_EMAIL: "not an email" });
  assert.equal(config.publicUrl, null);
  assert.equal(config.contactEmail, null);
  assert.equal(userAgent, "Sluicify/0.1");
  const plain = await load({ PUBLIC_URL: "http://insecure.example" });
  assert.equal(plain.config.publicUrl, null);
});
