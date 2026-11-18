import { test } from "node:test";
import assert from "node:assert/strict";
import { assertPublicUrl } from "../src/middleware/validateUrl.js";

const BLOCKED = [
  "http://127.0.0.1/",
  "http://2130706433/", // decimal 127.0.0.1
  "http://0x7f.1/",
  "http://127.1/",
  "http://localhost./",
  "http://10.1.2.3/",
  "http://169.254.169.254/latest/meta-data",
  "http://[::1]/",
  "http://[::]/",
  "http://[::ffff:7f00:1]/", // IPv4-mapped, hex form
  "http://[::7f00:1]/", // IPv4-compatible
  "http://[64:ff9b::7f00:1]/", // NAT64
  "http://[2002:7f00:1::]/", // 6to4
  "http://[fec0::1]/",
  "http://[fd00::1]/",
  "file:///etc/passwd",
  "javascript:alert(1)",
  "http://user:pass@example.com/",
  "not a url",
];

test("assertPublicUrl blocks private, special and malformed targets", async () => {
  for (const url of BLOCKED) {
    await assert.rejects(assertPublicUrl(url), undefined, url);
  }
  await assert.rejects(assertPublicUrl(["https://example.com"]));
  await assert.rejects(assertPublicUrl(`https://example.com/${"a".repeat(2100)}`));
});

test("assertPublicUrl allows public literal addresses", async () => {
  assert.equal((await assertPublicUrl("http://1.1.1.1/")).hostname, "1.1.1.1");
  assert.equal((await assertPublicUrl("http://[2606:4700:4700::1111]/")).hostname, "[2606:4700:4700::1111]");
});

test("a domain that does not exist gets a plain message, not the resolver's text", async () => {
  await assert.rejects(assertPublicUrl("https://no-such-site.invalid/"), { message: "We couldn't find that site. Check the address." });
});

test("only the standard web ports are allowed, with a plain message", async () => {
  for (const url of ["http://1.1.1.1:8080/", "https://1.1.1.1:8443/", "http://1.1.1.1:22/", "http://1.1.1.1:6379/", "http://1.1.1.1:25/", "https://1.1.1.1:3000/"]) {
    await assert.rejects(assertPublicUrl(url), { message: "Only the standard web ports (80 and 443) are allowed" }, url);
  }
  assert.equal((await assertPublicUrl("http://1.1.1.1/")).port, "");
  assert.equal((await assertPublicUrl("http://1.1.1.1:80/")).hostname, "1.1.1.1");
  assert.equal((await assertPublicUrl("https://1.1.1.1:443/")).hostname, "1.1.1.1");
  assert.equal((await assertPublicUrl("https://1.1.1.1:80/")).hostname, "1.1.1.1", "80 and 443 are each allowed on either scheme");
});

test("newly listed special-use ranges are refused", async () => {
  for (const url of ["http://192.31.196.1/", "http://192.52.193.1/", "http://192.175.48.1/", "http://[2001:10::1]/", "http://[2620:4f:8000::1]/"]) {
    await assert.rejects(assertPublicUrl(url), { message: "That address is not allowed" }, url);
  }
});
