import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { client, startApp } from "./helpers/harness.js";
import { parseTrustedProxies } from "../src/trustedProxies.js";

// Who the app believes the visitor is. The only way to learn it from a request is X-Forwarded-For, and only
// from a direct peer that is explicitly listed. The test peer here is always 127.0.0.1 (the app listens there).
// The app logs the address it attributes a failed sign-in to, which is what these tests read back.

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

// Where the peer is whoever is in `trusted`. Returns { ip, remaining } for one request with these headers.
async function attribution(app, headers) {
  const logs = [];
  const spy = mock.method(console, "log", (line) => logs.push(String(line)));
  let res;
  try {
    res = await client(app.base).request("/auth/google/callback?state=nope", { headers });
  } finally {
    spy.mock.restore();
  }
  const line = logs.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((l) => l?.event === "sign_in_failed");
  return { ip: line?.ip, remaining: Number(res.headers.get("ratelimit-remaining")) };
}
const xff = (v) => ({ "x-forwarded-for": v });

test("a caller that is not a listed proxy cannot choose its IP: forged, multi-value and IPv6 values are all ignored", async () => {
  const app = await startApp({ fake, config: { trustedProxies: ["10.99.0.1"] } }); // the real tunnel is elsewhere; this peer is a plain caller
  for (const value of ["203.0.113.9", "6.6.6.6, 203.0.113.9", "203.0.113.9, 10.99.0.1", "10.99.0.1", "2001:db8::1", "garbage", "203.0.113.9, 6.6.6.6, 7.7.7.7"]) {
    assert.equal((await attribution(app, xff(value))).ip, "127.0.0.1", `X-Forwarded-For: ${value}`);
  }
  // header spelled differently, or sent twice
  assert.equal((await attribution(app, { "X-Forwarded-For": "203.0.113.9", "x-real-ip": "203.0.113.10", forwarded: "for=203.0.113.11", "cf-connecting-ip": "203.0.113.12" })).ip, "127.0.0.1");
  // and all of it shares ONE bucket, so changing the forged value does not reset the count
  const a = await attribution(app, xff("198.51.100.1"));
  const b = await attribution(app, xff("198.51.100.2"));
  assert.equal(b.remaining, a.remaining - 1, "a different forged address did not get a fresh allowance");
  await app.close();
});

test("with nobody listed (the default), no header is ever believed", async () => {
  const app = await startApp({ fake, config: { trustedProxies: [] } });
  assert.equal((await attribution(app, xff("203.0.113.9"))).ip, "127.0.0.1");
  await app.close();
});

test("positive control: a listed proxy's forwarded address is used, taking the rightmost non-proxy value", async () => {
  const app = await startApp({ fake, config: { trustedProxies: ["127.0.0.1"] } });
  assert.equal((await attribution(app, xff("203.0.113.9"))).ip, "203.0.113.9", "what the tunnel reports is used");
  assert.equal((await attribution(app, xff("6.6.6.6, 203.0.113.9"))).ip, "203.0.113.9", "a value the visitor put in front is ignored");
  assert.equal((await attribution(app, xff("6.6.6.6, 5.5.5.5, 203.0.113.9"))).ip, "203.0.113.9");
  assert.equal((await attribution(app, xff("203.0.113.9, 127.0.0.1"))).ip, "203.0.113.9", "the proxy's own address at the end is skipped");
  assert.equal((await attribution(app, xff("2001:db8::1"))).ip, "2001:db8::1", "IPv6 visitors work");
  assert.equal((await attribution(app, {})).ip, "127.0.0.1", "no header: the peer itself");
  // two visitors behind the proxy get two buckets; one visitor stays in one
  const a1 = await attribution(app, xff("198.51.100.1"));
  const b1 = await attribution(app, xff("198.51.100.2"));
  const a2 = await attribution(app, xff("6.6.6.6, 198.51.100.1"));
  assert.equal(b1.remaining, a1.remaining, "a different visitor has their own allowance");
  assert.equal(a2.remaining, a1.remaining - 1, "the same visitor, whatever they prepend, shares theirs");
  await app.close();
});

test("even from a listed proxy, a value that is not an address never becomes a bucket of its own", async () => {
  const app = await startApp({ fake, config: { trustedProxies: ["127.0.0.1"] } });
  const first = await attribution(app, xff("not-an-ip-1"));
  const second = await attribution(app, xff("not-an-ip-2"));
  assert.equal(first.ip, "127.0.0.1");
  assert.equal(second.ip, "127.0.0.1");
  assert.equal(second.remaining, first.remaining - 1);
  await app.close();
});

test("TRUSTED_PROXIES is read strictly: single addresses or narrow ranges only, anything else is dropped", () => {
  assert.deepEqual(parseTrustedProxies("172.29.77.10, 172.29.77.11").trusted, ["172.29.77.10", "172.29.77.11"]);
  assert.deepEqual(parseTrustedProxies("172.29.77.0/24,fd00:1:2:3::/64,::1,10.0.0.5/32").trusted, ["172.29.77.0/24", "fd00:1:2:3::/64", "::1", "10.0.0.5/32"]);
  for (const bad of ["0.0.0.0/0", "::/0", "10.0.0.0/8", "172.16.0.0/16", "172.29.77.0/23", "fd00::/48", "1.2.3.4/33", "1.2.3.4/-1", "1.2.3.4/x", "1.2.3.4/24/1", "loopback", "linklocal", "uniquelocal", "garbage", "*", "true", "1", "1.2.3", "999.1.1.1", "tunnel"]) {
    const r = parseTrustedProxies(bad);
    assert.deepEqual(r.trusted, [], `${bad} must not be trusted`);
    assert.deepEqual(r.rejected, [bad]);
  }
  assert.deepEqual(parseTrustedProxies("").trusted, []);
  assert.deepEqual(parseTrustedProxies(undefined).trusted, []);
  assert.deepEqual(parseTrustedProxies(" , ,").trusted, []);
  const mixed = parseTrustedProxies("172.29.77.10,oops,0.0.0.0/0");
  assert.deepEqual(mixed, { trusted: ["172.29.77.10"], rejected: ["oops", "0.0.0.0/0"] });
});
