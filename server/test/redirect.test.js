import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { follow, startLab } from "./helpers/redirectLab.js";

// Redirects and address checks, deterministically: a public-looking site that redirects to private
// places, the real gateway code and address policy, a fixed DNS table, and counters on every private
// target. See helpers/redirectLab.js for exactly what is real and what is stubbed.
// (Fixture-level only: Docker networking and the sandboxed Chromium are checked by scripts/verify-isolation.sh.)

let lab;
before(async () => {
  lab = await startLab();
});
after(() => lab.close());

const start = (to) => `http://public.test:${lab.ports.site}/redir?to=${encodeURIComponent(to)}`;
const last = (chain) => chain[chain.length - 1];

function targets() {
  const { v4, v6 } = lab.ports;
  const t = [
    `http://127.0.0.1:${v4}/secret`,
    `http://localhost:${v4}/`,
    `http://0x7f.1:${v4}/`,
    `http://2130706433:${v4}/`,
    `http://127.1:${v4}/`,
    `http://[::ffff:127.0.0.1]:${v4}/`,
    "http://10.0.0.5/",
    "http://192.168.1.1/",
    "http://172.16.0.1/",
    "http://100.64.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fd00::1]/",
    "http://[fe80::1]/",
    "http://[64:ff9b::7f00:1]/",
    "http://[2002:7f00:1::]/",
    "http://private.test/",
    "http://mixed.test/",
    "http://meta.test/",
    `http://loop.test:${v4}/`,
    "http://v6private.test/",
    "http://mapped.test/",
    "http://nat64.test/",
    "//10.0.0.5/scheme-relative",
    "https://10.0.0.5/",
    "https://169.254.169.254/",
    "https://private.test/",
    "https://[fd00::1]/",
  ];
  if (v6) t.push(`http://[::1]:${v6}/`, `http://v6loop.test:${v6}/`, `https://[::1]:${v6}/`);
  return t;
}

test("positive controls: a redirect between public pages is followed, so the refusals below mean something", async () => {
  const before = lab.attempts.length;
  for (const status of ["302", "301"]) {
    const chain = await follow(lab.proxyPort, `http://public.test:${lab.ports.site}/redir?status=${status}&to=${encodeURIComponent(`http://public.test:${lab.ports.site}/ok`)}`);
    assert.deepEqual(chain.map((c) => c.status), [Number(status), 200]);
    assert.match(last(chain).body, /public page/);
  }
  assert.ok(lab.attempts.length > before, "the gateway really connected to the approved fixture");
});

test("a public page that redirects to any private, loopback, link-local, metadata, mapped or translated address is refused at the next hop", async () => {
  for (const target of targets()) {
    const chain = await follow(lab.proxyPort, start(target));
    const end = last(chain);
    assert.equal(chain[0].status, 302, `${target}: the public hop itself was passed on`);
    assert.equal(chain.length, 2, `${target}: followed once, then stopped`);
    assert.equal(end.status, 403, `${target}: refused`);
    if (target.startsWith("http:")) assert.equal(end.blocked, true, `${target}: refused by the gateway itself (carries its marker)`);
    assert.ok(!JSON.stringify(chain).includes("PRIVATE-"), `${target}: no private content came back`);
  }
});

test("every one of those refusals came from the address policy, not from the port rule or an error", () => {
  const refused = lab.decisions.filter((d) => d.verdict === "refused");
  assert.ok(refused.length >= targets().length - 4, `expected a policy refusal per target, saw ${refused.length}`);
  assert.ok(refused.every((d) => /not allowed/.test(d.why)), "all refused as 'not allowed'");
  const hosts = new Set(refused.map((d) => d.host));
  for (const h of ["10.0.0.5", "169.254.169.254", "private.test", "mixed.test", "meta.test", "mapped.test", "nat64.test", "v6private.test", "127.0.0.1", "localhost"]) {
    assert.ok([...hosts].some((x) => x.replace(/^\[|\]$/g, "").includes(h)), `${h} was judged and refused`);
  }
});

test("blocked destinations are never contacted: not one connection reached a private fixture, and the gateway tried only the one approved place", () => {
  assert.deepEqual(lab.contacted(), { v4: 0, v6: 0, hits: 0 }, "IPv4 and IPv6 private fixtures saw nothing");
  const allowed = new Set([`127.0.0.1:${lab.ports.site}`]); // the lab's stand-in for the approved public site
  const stray = lab.attempts.filter((a) => !allowed.has(a));
  assert.deepEqual(stray, [], "no other connection was even attempted (the spy sees every outgoing call the gateway makes)");
  assert.ok(lab.attempts.length > 0, "and the spy was working");
});

test("an address that changes between lookups is judged once per request, and the connection uses the answer that was judged", async () => {
  const url = `http://rebind.test:${lab.ports.site}/ok`;
  const hitsBefore = lab.fixtures.site.hits;
  const first = await follow(lab.proxyPort, url);
  assert.equal(last(first).status, 200, "answered public the first time: allowed");
  const second = await follow(lab.proxyPort, url);
  assert.equal(last(second).status, 403, "answered private the next time: refused");
  const third = await follow(lab.proxyPort, url);
  assert.equal(last(third).status, 403, "and it stays refused");
  assert.equal(lab.lookups.filter((n) => n === "rebind.test").length, 3, "one lookup per request, never a second one to connect with");
  assert.equal(lab.fixtures.site.hits - hitsBefore, 1, "only the request judged public reached anything");
  assert.equal(lab.contacted().hits, 0);
});

test("redirects the browser would never follow stop at the browser, and nothing is attempted for them", async () => {
  const before = lab.attempts.length;
  for (const target of ["file:///etc/passwd", "ftp://10.0.0.5/", "gopher://169.254.169.254/", "javascript:alert(1)"]) {
    const chain = await follow(lab.proxyPort, start(target));
    assert.equal(chain.length, 2);
    assert.equal(last(chain).stopped, "not a web address", target);
  }
  assert.equal(lab.attempts.length - before, 4, "only the four public hops were attempted");
});

test("a redirect to a non-web port on a public name is refused by the port rule, also without a connection", async () => {
  const chain = await follow(lab.proxyPort, start("http://public.test:8080/"));
  assert.equal(last(chain).status, 403);
  assert.equal(last(chain).blocked, true);
  assert.deepEqual(lab.attempts.filter((a) => a.endsWith(":8080")), []);
});

test("which IPv6 paths this run covered is stated, not assumed", () => {
  console.log(JSON.stringify({ event: "redirect_lab", ipv6LoopbackFixture: lab.hasV6 }));
  assert.equal(typeof lab.hasV6, "boolean");
});
