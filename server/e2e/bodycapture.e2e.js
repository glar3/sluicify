// Real Chromium, real scanner code (browserScan), real gateway code behind it, a local fixture site under a .test name.
// Meant to run INSIDE the hardened scanner image (scripts/isolation/run-capture-e2e.sh): the sandboxed Chromium the
// scanner really uses, no network at all. Proves the capture wiring in browserScan against a real browser:
//   - what is kept and what is skipped, with reasons; the kept text is exactly what the fixture served
//   - capture causes no request the page did not make (per-path server counts equal a plain scan's)
//   - the scanner's own gate: no fixture list, a host that is not on it, a redirect off it, an unvalidated Chromium
//   - the answer survives the real encode and validateCapture path
//
//   BODY_CAPTURE_FIXTURE_HOSTS=fx.test node e2e/bodycapture.e2e.js            (the main run)
//   node e2e/bodycapture.e2e.js                                               (no list: capture must refuse)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { createEgressProxy } from "../src/scanner/egressProxy.js";
import { resolvePublicHost } from "../src/middleware/validateUrl.js";

const hasList = Boolean(process.env.BODY_CAPTURE_FIXTURE_HOSTS);
const sha = (s) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");
const out = (name, ok, detail) => console.log(JSON.stringify({ name, ok, ...(ok ? {} : { detail }) }));
let failed = 0;
const check = (name, fn) =>
  Promise.resolve()
    .then(fn)
    .then(() => out(name, true))
    .catch((e) => {
      failed++;
      out(name, false, String(e.message).slice(0, 400));
    });

// ---- the fixture site (every name below points at it) ----------------------------------------------------------
const APP = "/* FAKE-SECRET-E2E é中 */ window.__app = 1;\n";
const CSS = "body { color: #123; } /* FAKE-CSS */\n";
const counts = {};
const site = http.createServer((req, res) => {
  const host = String(req.headers.host).split(":")[0];
  const path = new URL(req.url, "http://x").pathname;
  counts[`${host}${path}`] = (counts[`${host}${path}`] ?? 0) + 1;
  const JS = { "content-type": "application/javascript" };
  if (path === "/page") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset=utf-8><title>fx</title><link rel=stylesheet href="/style.css"><script src="/app.js"></script><script src="/ver.js"></script><script src="http://other.test:${port}/cdn.js"></script><script src="/cookie.js"></script><script src="/private.js"></script><script src="/big.js"></script><script src="/html.js"></script><script src="/latin1.js"></script><p>fixture</p>`);
  if (path === "/redir") return res.writeHead(302, { location: `http://other.test:${port}/page` }).end();
  // version A the first time it is asked for, version B every time after: what a page that changes would do
  if (path === "/ver.js") return res.writeHead(200, JS).end(`/* ver.js version ${counts[`${host}/ver.js`] === 1 ? "A" : "B"} */\n`);
  if (path === "/app.js") return res.writeHead(200, JS).end(APP);
  if (path === "/style.css") return res.writeHead(200, { "content-type": "text/css" }).end(CSS);
  if (path === "/cdn.js") return res.writeHead(200, JS).end("/* a third party's script: never kept */\n");
  if (path === "/cookie.js") return res.writeHead(200, { ...JS, "set-cookie": "t=FAKE; Path=/" }).end("/* sets a cookie */\n");
  if (path === "/private.js") return res.writeHead(200, { ...JS, "cache-control": "private, max-age=60" }).end("/* private */\n");
  if (path === "/big.js") return res.writeHead(200, JS).end(Buffer.alloc(300 * 1024, 0x3b));
  if (path === "/html.js") return res.writeHead(200, JS).end("<!doctype html><p>markup served as a script</p>\n");
  if (path === "/latin1.js") return res.writeHead(200, { "content-type": "application/javascript; charset=iso-8859-1" }).end(Buffer.from("/* caf\xe9 */\n", "latin1"));
  res.writeHead(404).end();
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const port = site.address().port;

// ---- the real gateway code with a stub DNS: both names answer with a public-looking address -------------------
const PUBLIC_IP = "93.184.215.14";
const lookup = async (name) => {
  if (name === "fx.test" || name === "other.test") return [{ address: PUBLIC_IP, family: 4 }];
  throw new Error("getaddrinfo ENOTFOUND");
};
const proxy = createEgressProxy({
  resolve: async (host) => {
    await resolvePublicHost(host, lookup); // the real address policy
    return { address: "127.0.0.1", family: 4 }; // the lab's only departure: there is no public host to connect to
  },
  ports: new Set([80, 443, port]),
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
process.env.EGRESS_PROXY = `http://127.0.0.1:${proxy.address().port}`;

const { browserScan, launchBrowser } = await import("../src/scanner/browserScan.js");
const { VALIDATED_CHROMIUM } = await import("../src/scanner/captureBoundary.js");
const { encode } = await import("../src/scanner/service.js");
const { validateCapture, newEpoch, newJobId } = await import("../src/scanner/protocol.js");

const probe = await launchBrowser();
const version = probe.version();
await probe.close();
console.log(JSON.stringify({ info: true, chromium: version, uid: process.getuid?.(), fixtureHosts: process.env.BODY_CAPTURE_FIXTURE_HOSTS ?? null }));

async function scan(path, { capture, host = "fx.test" } = {}) {
  for (const k of Object.keys(counts)) delete counts[k];
  const result = await browserScan(new URL(`http://${host}:${port}${path}`), { capture });
  return { result, counts: { ...counts } };
}
const urls = (r) => r.entries.map((e) => `${e.method} ${e.url.replace(`:${port}`, "")} ${e.status}`).sort();
const reasons = (r) => r.bodiesStatus.skipped;

if (hasList) {
  const kept = await scan("/page", { capture: true });
  const plain = await scan("/page", { capture: false });

  await check("not running as root, in a Chromium that passed the V0 matrix", () => {
    assert.notEqual(process.getuid?.(), 0);
    assert.ok(VALIDATED_CHROMIUM.has(version), `Chromium ${version} is not on the validated list`);
  });
  await check("a scan that asks for capture on a fixture host keeps exactly the first-party script and stylesheet, as served", () => {
    assert.equal(kept.result.bodiesStatus.state, "captured");
    assert.deepEqual(kept.result.bodies.map((b) => new URL(b.url).pathname).sort(), ["/app.js", "/style.css", "/ver.js"]);
    const byPath = Object.fromEntries(kept.result.bodies.map((b) => [new URL(b.url).pathname, b]));
    assert.equal(byPath["/app.js"].text, APP);
    assert.equal(byPath["/style.css"].text, CSS);
    assert.equal(sha(byPath["/app.js"].text), sha(APP), "the UTF-8 text, hash for hash");
    assert.equal(byPath["/app.js"].bytes, Buffer.byteLength(APP));
  });
  await check("everything else is skipped, each with its own reason, and no text of any of it leaves the scanner", () => {
    const r = reasons(kept.result);
    assert.equal(r["host-not-allowed"], 1, JSON.stringify(r)); // the third party's script
    assert.equal(r["set-cookie"], 1, JSON.stringify(r));
    assert.equal(r["cache-private-or-no-store"], 1, JSON.stringify(r));
    assert.equal(r["too-large"], 1, JSON.stringify(r));
    assert.equal(r["html-like-content"], 1, JSON.stringify(r));
    assert.equal(r["non-utf8-charset-declared"], 1, JSON.stringify(r));
    const sent = JSON.stringify(kept.result);
    for (const never of ["third party's script", "sets a cookie", "/* private */", "markup served"]) assert.ok(!sent.includes(never), `${never} must not be in the answer`);
  });
  await check("capture causes no request the page did not make: per-path server counts and the scan's requests equal a plain scan", () => {
    assert.deepEqual(kept.counts, plain.counts);
    assert.deepEqual(urls(kept.result), urls(plain.result));
    assert.equal(kept.result.finalUrl, plain.result.finalUrl);
    assert.ok(Object.values(kept.counts).every((n) => n === 1), "each resource was fetched exactly once");
  });
  await check("original versus later: the captured text is version A while the site now serves version B, and capture asked for nothing", async () => {
    const ver = kept.result.bodies.find((b) => b.url.endsWith("/ver.js"));
    assert.equal(ver.text, "/* ver.js version A */\n", "what the page was served during the scan");
    assert.equal(kept.counts["fx.test/ver.js"], 1, "the page fetched it once, and capture fetched nothing");
    // (node:http, because fetch refuses to override the Host header)
    const later = await new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port, path: "/ver.js", headers: { host: "fx.test" } }, (r) => {
        let t = "";
        r.on("data", (c) => (t += c));
        r.on("end", () => resolve(t));
      }).on("error", reject);
    });
    assert.equal(later, "/* ver.js version B */\n", "CONTROL: a later request really does get version B, so the counter and the comparison can tell them apart");
    assert.equal(counts["fx.test/ver.js"], 2, "and the control request is the only extra one");
  });
  await check("a scan that does not ask for capture has no bodies and says it is off", () => {
    assert.deepEqual(plain.result.bodies, []);
    assert.deepEqual(plain.result.bodiesStatus, { state: "off", reason: "not-requested", skipped: {} });
  });
  await check("the answer survives the real encode and the app's validateCapture, bodies intact", () => {
    const wire = encode(newJobId(), newEpoch(), kept.result);
    const back = validateCapture(JSON.parse(wire).capture);
    assert.equal(back.bodies.length, 3);
    assert.equal(back.bodies.find((b) => b.url.endsWith("/app.js")).text, APP);
    assert.equal(back.bodiesStatus.state, "captured");
  });
  await check("a target that is not a fixture host is scanned normally but nothing is captured", async () => {
    const { result } = await scan("/page", { capture: true, host: "other.test" });
    assert.deepEqual(result.bodies, []);
    assert.deepEqual([result.bodiesStatus.state, result.bodiesStatus.reason], ["disabled", "host-not-allowed"]);
    assert.ok(result.entries.length > 3, "the scan itself ran");
  });
  await check("a fixture page that redirects off the fixture hosts keeps nothing", async () => {
    const { result } = await scan("/redir", { capture: true });
    assert.deepEqual(result.bodies, []);
    assert.deepEqual([result.bodiesStatus.state, result.bodiesStatus.reason], ["disabled", "final-host-not-allowed"]);
    assert.ok(result.entries.length > 3);
  });
  await check("an unvalidated Chromium build turns capture off and the scan is otherwise identical", async () => {
    VALIDATED_CHROMIUM.delete(version);
    try {
      const { result, counts: c } = await scan("/page", { capture: true });
      assert.deepEqual(result.bodies, []);
      assert.deepEqual([result.bodiesStatus.state, result.bodiesStatus.reason], ["disabled", "chromium-version-not-validated"]);
      assert.deepEqual(c, plain.counts);
      assert.deepEqual(urls(result), urls(plain.result));
    } finally {
      VALIDATED_CHROMIUM.add(version);
    }
  });
} else {
  await check("with no fixture list on the scanner, a ticket that asks for capture gets none, whatever the page is", async () => {
    const { result } = await scan("/page", { capture: true });
    assert.deepEqual(result.bodies, []);
    assert.deepEqual([result.bodiesStatus.state, result.bodiesStatus.reason], ["disabled", "capture-not-configured"]);
    assert.ok(result.entries.length > 3, "the scan itself ran");
  });
}

proxy.close();
site.close();
console.log(JSON.stringify({ summary: true, failed }));
process.exit(failed ? 1 : 0);
