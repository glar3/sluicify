import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeCookies } from "../src/analysis/cookies.js";

const raw = [
  { name: "session", value: "s3cr3t-token", domain: "www.bbc.com", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" },
  { name: "IDE", value: "AHWqTUm-tracking-id", domain: ".doubleclick.net", path: "/", expires: 1830000000, httpOnly: true, secure: true, sameSite: "None" },
  { name: "ckns_policy", value: "111", domain: ".bbc.com", path: "/", expires: 1800000000, httpOnly: false, secure: false, sameSite: "Lax" },
];

test("cookie values never make it into the summary", () => {
  const out = summarizeCookies(raw, "bbc.com");
  const json = JSON.stringify(out);
  for (const c of raw) assert.ok(!json.includes(c.value), `leaked value of ${c.name}`);
  for (const c of out) assert.ok(!("value" in c));
});

test("cookies are split first/third party, session cookies have no expiry, third party first", () => {
  const out = summarizeCookies(raw, "bbc.com");
  assert.deepEqual(out.map((c) => [c.name, c.domain, c.thirdParty]), [
    ["IDE", "doubleclick.net", true],
    ["ckns_policy", "bbc.com", false],
    ["session", "www.bbc.com", false],
  ]);
  assert.equal(out.find((c) => c.name === "session").expires, null);
  assert.equal(out.find((c) => c.name === "IDE").expires, 1830000000);
});
