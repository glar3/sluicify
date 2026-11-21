// Real mode, sealed: real Chromium, real scanner code (browserScan), real gateway code, and a local fixture site that
// plays ordinary public sites under RFC 2606 names (www.example.com, cdn.example.net). Nothing here can reach a real
// site: it is meant to run inside the hardened scanner image with `--network none` (scripts/isolation/run-capture-e2e.sh),
// where the fixture listens on 127.0.0.1:80 (the container is given net.ipv4.ip_unprivileged_port_start=80 for that,
// inside its own network namespace only). The gateway keeps its deployed port policy (80 and 443 only) and the real
// address policy; the one test-only departure is the existing `resolve` hook: names are checked by the real policy on a
// stub DNS, then connected to loopback, because there is no public host to connect to.
//
//   BODY_CAPTURE_SCANNER_MODE=real node e2e/bodycapture-real.e2e.js     (the scanner switched to real mode)
//   node e2e/bodycapture-real.e2e.js                                     (the default: the same scan keeps nothing)
import assert from "node:assert/strict";
import http from "node:http";
import { createEgressProxy } from "../src/scanner/egressProxy.js";
import { resolvePublicHost } from "../src/middleware/validateUrl.js";

const realMode = process.env.BODY_CAPTURE_SCANNER_MODE === "real";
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

// ---- the fixture "public sites" (one server, told apart by the Host header) ----------------------------------------
const APP = "/* first party, FAKE-REAL-E2E é中 */ window.__app = 1;\n";
const CSS = "body { color: #321; } /* FAKE-REAL-CSS */\n";
const LIB = "/* a CDN library, FAKE-REAL-LIB */ window.__lib = 1;\n";
const counts = {};
const site = http.createServer((req, res) => {
  const host = String(req.headers.host).split(":")[0];
  const path = new URL(req.url, "http://x").pathname;
  counts[`${host}${path}`] = (counts[`${host}${path}`] ?? 0) + 1;
  const JS = { "content-type": "application/javascript" };
  if (host === "www.example.com" && path === "/page") {
    return res
      .writeHead(200, { "content-type": "text/html" })
      .end(
        "<!doctype html><meta charset=utf-8><title>real</title>" +
          '<link rel=stylesheet href="/style.css"><script src="/app.js"></script><script src="/ver.js"></script>' +
          '<script src="http://cdn.example.net/lib.js"></script>' + // a third party on a public name: kept in real mode
          '<script src="/cookie.js"></script><script src="/private.js"></script><script src="/html.js"></script>' +
          '<script src="http://10.0.0.5/internal.js"></script>' + // a private address: the gateway refuses it
          '<script src="http://cdn.example.net:8080/odd.js"></script>' + // a non-web port: the gateway refuses it
          '<script src="http://intranet/dev.js"></script>', // a single-label name: never resolves
      );
  }
  if (path === "/ver.js") return res.writeHead(200, JS).end(`/* ver.js version ${counts[`${host}/ver.js`] === 1 ? "A" : "B"} */\n`);
  if (path === "/app.js") return res.writeHead(200, JS).end(APP);
  if (path === "/style.css") return res.writeHead(200, { "content-type": "text/css" }).end(CSS);
  if (host === "cdn.example.net" && path === "/lib.js") return res.writeHead(200, JS).end(LIB);
  if (path === "/cookie.js") return res.writeHead(200, { ...JS, "set-cookie": "t=FAKE; Path=/" }).end("/* sets a cookie */\n");
  if (path === "/private.js") return res.writeHead(200, { ...JS, "cache-control": "private, max-age=60" }).end("/* private */\n");
  if (path === "/html.js") return res.writeHead(200, JS).end("<!doctype html><p>markup served as a script</p>\n");
  res.writeHead(404).end();
});
await new Promise((resolve, reject) => site.once("error", reject).listen(80, "127.0.0.1", resolve));

// ---- the real gateway code: deployed port policy, real address policy on a stub DNS --------------------------------
const PUBLIC_IP = "93.184.215.14";
const PUBLIC_NAMES = new Set(["www.example.com", "cdn.example.net"]);
const lookup = async (name) => {
  if (PUBLIC_NAMES.has(name)) return [{ address: PUBLIC_IP, family: 4 }];
  throw new Error("getaddrinfo ENOTFOUND");
};
let connections = 0;
const proxy = createEgressProxy({
  resolve: async (host) => {
    await resolvePublicHost(host, lookup); // the real address policy: literals and every answer are checked
    connections++;
    return { address: "127.0.0.1", family: 4 }; // the lab's only departure: there is no public host to connect to
  },
  // no `ports`: the deployed default (80 and 443 only)
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
process.env.EGRESS_PROXY = `http://127.0.0.1:${proxy.address().port}`;

const { browserScan, launchBrowser } = await import("../src/scanner/browserScan.js");
const { VALIDATED_CHROMIUM } = await import("../src/scanner/captureBoundary.js");
const { settings } = await import("../src/scanner/settings.js");
const { encode } = await import("../src/scanner/service.js");
const { validateCapture, newEpoch, newJobId } = await import("../src/scanner/protocol.js");

const probe = await launchBrowser();
const version = probe.version();
await probe.close();
console.log(JSON.stringify({ info: true, chromium: version, uid: process.getuid?.(), scannerMode: settings.captureMode }));

async function scan(target, { capture }) {
  for (const k of Object.keys(counts)) delete counts[k];
  const result = await browserScan(new URL(target), { capture });
  return { result, counts: { ...counts } };
}
const urls = (r) => r.entries.map((e) => `${e.method} ${e.url} ${e.status}`).sort();
const PAGE = "http://www.example.com/page";

if (realMode) {
  const kept = await scan(PAGE, { capture: true });
  const plain = await scan(PAGE, { capture: false });
  const byUrl = Object.fromEntries(kept.result.bodies.map((b) => [b.url, b]));

  await check("not running as root, in a Chromium that passed the V0 matrix, with the scanner's own switch on real", () => {
    assert.notEqual(process.getuid?.(), 0);
    assert.ok(VALIDATED_CHROMIUM.has(version), `Chromium ${version} is not on the validated list`);
    assert.equal(settings.captureMode, "real");
  });
  await check("real mode keeps the page's own script and stylesheet AND a public third party's script, exactly as served", () => {
    assert.equal(kept.result.bodiesStatus.state, "captured", JSON.stringify(kept.result.bodiesStatus));
    assert.deepEqual(Object.keys(byUrl).sort(), ["http://cdn.example.net/lib.js", "http://www.example.com/app.js", "http://www.example.com/style.css", "http://www.example.com/ver.js"]);
    assert.equal(byUrl["http://www.example.com/app.js"].text, APP);
    assert.equal(byUrl["http://www.example.com/style.css"].text, CSS);
    assert.equal(byUrl["http://cdn.example.net/lib.js"].text, LIB);
  });
  await check("the cookie, private and markup exclusions are unchanged in real mode, each with its own reason", () => {
    const r = kept.result.bodiesStatus.skipped;
    assert.equal(r["set-cookie"], 1, JSON.stringify(r));
    assert.equal(r["cache-private-or-no-store"], 1, JSON.stringify(r));
    assert.equal(r["html-like-content"], 1, JSON.stringify(r));
    const sent = JSON.stringify(kept.result.bodies);
    for (const never of ["sets a cookie", "/* private */", "markup served"]) assert.ok(!sent.includes(never), `${never} must not be kept`);
  });
  await check("a private address, a non-web port and a single-label name are never contacted, so nothing of them is kept", () => {
    for (const k of Object.keys(kept.counts)) assert.ok(!/10\.0\.0\.5|intranet|:8080/.test(k), `the fixture was reached as ${k}`);
    assert.ok(!Object.keys(byUrl).some((u) => /10\.0\.0\.5|intranet|:8080/.test(u)), "none of them is a kept body");
    const seen = urls(kept.result).join("\n");
    assert.match(seen, /internal\.js/, "the page did ask for the private-address script (so the refusal was exercised)");
  });
  await check("capture causes no request the page did not make: per-path counts and the scan's requests equal a plain scan", () => {
    assert.deepEqual(kept.counts, plain.counts);
    assert.deepEqual(urls(kept.result), urls(plain.result));
    assert.ok(Object.values(kept.counts).every((n) => n === 1), "each resource was fetched exactly once");
  });
  await check("original versus later: version A is kept while the site now serves version B, and capture asked for nothing", async () => {
    assert.equal(byUrl["http://www.example.com/ver.js"].text, "/* ver.js version A */\n");
    const later = await new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port: 80, path: "/ver.js", headers: { host: "www.example.com" } }, (r) => {
        let t = "";
        r.on("data", (c) => (t += c));
        r.on("end", () => resolve(t));
      }).on("error", reject);
    });
    assert.equal(later, "/* ver.js version B */\n", "CONTROL: a later request really gets version B");
  });
  await check("the answer survives the real encode and the app's validateCapture, the public bodies intact", () => {
    const back = validateCapture(JSON.parse(encode(newJobId(), newEpoch(), kept.result)).capture);
    assert.equal(back.bodiesStatus.state, "captured");
    assert.equal(back.bodies.find((b) => b.url === "http://cdn.example.net/lib.js").text, LIB);
  });
  await check("an unvalidated Chromium build turns real-mode capture off and the scan is otherwise identical", async () => {
    VALIDATED_CHROMIUM.delete(version);
    try {
      const { result, counts: c } = await scan(PAGE, { capture: true });
      assert.deepEqual(result.bodies, []);
      assert.deepEqual([result.bodiesStatus.state, result.bodiesStatus.reason], ["disabled", "chromium-version-not-validated"]);
      assert.deepEqual(c, plain.counts);
    } finally {
      VALIDATED_CHROMIUM.add(version);
    }
  });
} else {
  await check("without the scanner's own real-mode switch, a ticket asking for capture on a public page gets none", async () => {
    assert.equal(settings.captureMode, "fixture");
    const { result } = await scan(PAGE, { capture: true });
    assert.deepEqual(result.bodies, []);
    assert.deepEqual([result.bodiesStatus.state, result.bodiesStatus.reason], ["disabled", "capture-not-configured"]);
    assert.ok(result.entries.length > 3, "the scan itself ran");
  });
}

proxy.close();
site.close();
console.log(JSON.stringify({ summary: true, failed, connections }));
process.exit(failed ? 1 : 0);
