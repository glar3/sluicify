// Real Chromium (this machine's, NOT the sandboxed one in the scanner container) behind the real gateway
// code, against the deterministic redirect lab: a public-looking site that redirects, or embeds, private
// addresses. Proves the browser really sends each redirect hop through the proxy as a new request, and that
// nothing private is contacted. Fixture-level: see test/helpers/redirectLab.js for what is stubbed.
//
//   npm --prefix server run test:e2e   (or: node e2e/redirect.e2e.js)
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { startLab } from "../test/helpers/redirectLab.js";

const lab = await startLab();
const { site, v4, v6 } = lab.ports;
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined, proxy: { server: `http://127.0.0.1:${lab.proxyPort}` } });
const step = (n) => console.log(`- ${n}`);

async function visit(url, wait = 1500) {
  const page = await browser.newPage();
  const seen = [];
  page.on("response", (r) => seen.push({ url: r.url(), status: r.status(), blocked: r.headers()["x-sluicify-blocked"] === "1" }));
  page.on("requestfailed", (r) => seen.push({ url: r.url(), failed: r.failure()?.errorText ?? "failed" }));
  const nav = await page.goto(url, { timeout: 15000 }).then((r) => r?.status(), (e) => String(e.message).split("\n")[0]);
  await page.waitForTimeout(wait);
  const body = await page.content().catch(() => "");
  await page.close();
  return { seen, nav, body };
}
// Only requests to the target's own host count (the redirecting URL merely mentions it in its query).
const onHost = (target) => (u) => new URL(u).host === new URL(target).host;
// refused = the gateway answered 403 with its marker, or the tunnel never opened; reached = a real answer
const verdict = (seen, match) => {
  const hits = seen.filter((s) => match(s.url));
  if (!hits.length) return "not attempted";
  return hits.every((h) => h.failed || h.blocked) ? "refused" : "reached";
};

step("positive control: a redirect between public pages loads through the gateway");
{
  const r = await visit(`http://public.test:${site}/redir?to=${encodeURIComponent(`http://public.test:${site}/ok`)}`, 200);
  assert.ok(r.body.includes("public page"), "the public redirect target loaded");
}

const redirectTargets = [
  `http://127.0.0.1:${v4}/secret`, `http://localhost:${v4}/`, `http://[::ffff:127.0.0.1]:${v4}/`, "http://10.0.0.5/", "http://192.168.1.1/",
  "http://169.254.169.254/latest/meta-data/", "http://[fd00::1]/", "http://[::ffff:a9fe:a9fe]/", "http://private.test/", "http://mixed.test/", "http://meta.test/", "http://mapped.test/",
  "https://10.0.0.5/", "https://169.254.169.254/", "https://private.test/",
  ...(v6 ? [`http://[::1]:${v6}/`] : []),
];
for (const target of redirectTargets) {
  step(`redirect from a public page to ${target}`);
  const r = await visit(`http://public.test:${site}/redir?to=${encodeURIComponent(target)}`, 300);
  const hop = verdict(r.seen, onHost(target));
  assert.equal(hop, "refused", `${target} was not refused (${JSON.stringify(r.seen)})`);
  assert.ok(!r.body.includes("PRIVATE-"), `private content came back for ${target}`);
}

step("a public page that embeds a private address as an image, a frame and a fetch");
for (const target of [`http://127.0.0.1:${v4}/x`, "http://169.254.169.254/x", "http://10.0.0.5/x", ...(v6 ? [`http://[::1]:${v6}/x`] : [])]) {
  const r = await visit(`http://public.test:${site}/embed?to=${encodeURIComponent(target)}`, 800);
  assert.equal(verdict(r.seen, onHost(target)), "refused", `${target} was not refused (${JSON.stringify(r.seen)})`);
  assert.ok(!r.body.includes("PRIVATE-"));
}

step("a name that answers public once and private afterwards is refused the second time");
{
  const a = await visit(`http://rebind.test:${site}/ok`, 100);
  assert.ok(a.body.includes("public page"), "judged public: loaded");
  const b = await visit(`http://rebind.test:${site}/ok`, 100);
  assert.ok(!b.body.includes("public page"), "judged private: refused");
}

step("not one private fixture connection, and the gateway only ever tried the one approved place");
assert.deepEqual(lab.contacted(), { v4: 0, v6: 0, hits: 0 });
const allowed = new Set([`127.0.0.1:${site}`]);
assert.deepEqual(lab.attempts.filter((a) => !allowed.has(a)), []);
console.log(JSON.stringify({ event: "redirect_e2e", ipv6LoopbackFixture: lab.hasV6, gatewayConnections: lab.attempts.length, privateFixtureConnections: 0 }));

await browser.close();
await lab.close();
console.log("redirect e2e passed");
