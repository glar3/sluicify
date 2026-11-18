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

test("PUBLIC_URL may be http only on localhost, and never carries a path", async () => {
  const { originOf } = await import("../src/config.js");
  assert.equal(originOf("http://localhost:3000"), "http://localhost:3000");
  assert.equal(originOf("http://127.0.0.1:3000"), "http://127.0.0.1:3000");
  assert.equal(originOf("http://localhost.evil.example"), null);
  assert.equal(originOf("https://sluicify.example/app"), null);
  assert.equal(originOf("https://user:pw@sluicify.example"), null);
  const local = await load({ PUBLIC_URL: "http://localhost:3000/" });
  assert.equal(local.config.publicUrl, "http://localhost:3000");
  assert.equal(local.userAgent, "Sluicify/0.1"); // the UA only names a real https site
});

test("a public https site refuses to start without a contact address", async () => {
  const { startupProblems } = await import("../src/config.js");
  assert.equal(startupProblems({ publicUrl: "https://sluicify.example", contactEmail: null }).length, 1);
  assert.equal(startupProblems({ publicUrl: "https://sluicify.example", contactEmail: "hi@sluicify.example" }).length, 0);
  assert.equal(startupProblems({ publicUrl: "http://localhost:3000", contactEmail: null }).length, 0, "local development is exempt");
  assert.equal(startupProblems({ publicUrl: null, contactEmail: null }).length, 0);
});

test("one scan at a time by default, and a mistyped limit falls back instead of turning into NaN", async () => {
  const dflt = await load({});
  assert.equal(dflt.config.maxConcurrentScans, 1);
  const typo = await load({ MAX_CONCURRENT_SCANS: "three", MAX_QUEUE_LENGTH: "-4", SCAN_TIMEOUT_MS: "" });
  assert.equal(typo.config.maxConcurrentScans, 1);
  assert.equal(typo.config.maxQueueLength, 3);
  assert.equal(typo.config.maxQueueWaitMs, 30000);
  assert.equal(typo.config.scanTimeoutMs, 15000);
  const raised = await load({ MAX_CONCURRENT_SCANS: "3" });
  assert.equal(raised.config.maxConcurrentScans, 3, "tunable");
});

test("there is no setting that runs a browser in the app or removes the sandbox", async () => {
  const { config } = await load({ CHROMIUM_SANDBOX: "0", BROWSER_CHANNEL: "chrome" });
  assert.equal("chromiumSandbox" in config, false);
  assert.equal("browserChannel" in config, false);
  assert.equal(config.scanner.enabled, true);
  assert.equal((await load({ SCANNING_ENABLED: "0" })).config.scanner.enabled, false);
});

test("the Compose defaults for concurrency and the queue are the same as the code's, and one variable feeds app and scanner", async () => {
  const { readFileSync } = await import("node:fs");
  const compose = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");
  const dflt = (name) => [...compose.matchAll(new RegExp(String.raw`${name}: \$\{${name}:-(\d+)\}`, "g"))].map((m) => Number(m[1]));
  const { config } = await load({});
  assert.deepEqual(dflt("MAX_CONCURRENT_SCANS"), [config.maxConcurrentScans, config.maxConcurrentScans], "app and scanner, same default");
  assert.deepEqual(dflt("MAX_QUEUE_LENGTH"), [config.maxQueueLength]);
  assert.deepEqual(dflt("MAX_QUEUE_WAIT_MS"), [config.maxQueueWaitMs]);
  assert.ok(!/MAX_CONCURRENT_SCANS:\s*["']?\d/.test(compose), "no hard-coded override that would undo the variable");
});
