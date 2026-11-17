import { test } from "node:test";
import assert from "node:assert/strict";
import { ipKey } from "../src/rateKey.js";

test("IPv4 addresses are used as they are", () => {
  assert.equal(ipKey("203.0.113.9"), "203.0.113.9");
  assert.equal(ipKey("::ffff:203.0.113.9"), "203.0.113.9");
});

test("IPv6 addresses in one /64 share a key, however they are written", () => {
  const a = ipKey("2001:db8:1:2::1");
  assert.equal(a, "2001:0db8:0001:0002::/64");
  assert.equal(ipKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), a);
  assert.equal(ipKey("2001:DB8:1:2:0:0:0:99"), a);
  assert.notEqual(ipKey("2001:db8:1:3::1"), a);
  assert.equal(ipKey("::1"), "0000:0000:0000:0000::/64");
});

test("odd input never throws", () => {
  assert.equal(ipKey(undefined), "unknown");
  assert.equal(ipKey(""), "unknown");
  assert.equal(ipKey("not an ip"), "not an ip");
  assert.match(ipKey("64:ff9b::192.0.2.1"), /::\/64$/);
  assert.match(ipKey("fe80::1%eth0"), /::\/64$/);
});
