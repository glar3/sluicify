import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createEgressProxy } from "../src/scanner/egressProxy.js";
import { resolvePublicHost } from "../src/middleware/validateUrl.js";

// A local fixture that records every connection made to it. A refusal message alone proves nothing:
// each "blocked" test also checks the fixture was never touched.
async function fixture(handler = (req, res) => res.end("fixture")) {
  const server = http.createServer((req, res) => {
    server.hits++;
    handler(req, res);
  });
  server.connectionsSeen = 0;
  server.hits = 0;
  server.on("connection", () => server.connectionsSeen++);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, server, seen: () => server.connectionsSeen, hits: () => server.hits, close: () => new Promise((r) => (server.close(r), server.closeAllConnections())) };
}
async function proxy(opts) {
  const server = createEgressProxy(opts);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, server, close: () => new Promise((r) => (server.close(r), server.closeAllConnections())) };
}
const forward = (port, url, headers = {}) =>
  new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: url, headers });
    req.on("response", (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      res.on("error", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", () => resolve({ status: "error" }));
    req.end();
  });
const connect = (port, target) =>
  new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: target });
    req.on("connect", (res, socket) => (socket.destroy(), resolve(res.statusCode)));
    req.on("response", (res) => (res.resume(), resolve(res.statusCode)));
    req.on("error", () => resolve("error"));
    req.end();
  });
// The only address policy that lets a local fixture through is an explicit stub; the real one never does.
const toFixture = async () => ({ address: "127.0.0.1", family: 4 });

test("private, loopback, metadata and odd address forms are refused by the real policy, and the fixture is never touched", async () => {
  const fx = await fixture();
  const p = await proxy({ ports: new Set([fx.port]) }); // only the address policy is under test here
  const forms = ["127.0.0.1", "localhost", "2130706433", "0x7f.1", "127.1", "[::ffff:7f00:1]", "[::ffff:127.0.0.1]", "[::1]", "0.0.0.0", "[::]", "169.254.169.254", "[::ffff:a9fe:a9fe]", "10.1.2.3", "100.64.0.9", "[fd00::1]", "[fe80::1]", "[64:ff9b::7f00:1]", "[2002:7f00:1::]"];
  for (const host of forms) {
    assert.equal((await forward(p.port, `http://${host}:${fx.port}/`)).status, 403, `forward ${host}`);
    assert.equal(await connect(p.port, `${host}:${fx.port}`), 403, `connect ${host}`);
  }
  assert.equal(fx.seen(), 0, "not one connection reached the fixture");
  await p.close();
  await fx.close();
});

test("positive control: the same fixture is reached when (and only when) the resolver says its address is allowed", async () => {
  const fx = await fixture();
  const p = await proxy({ resolve: toFixture, ports: new Set([fx.port]) });
  const r = await forward(p.port, `http://fixture.test:${fx.port}/`, { host: "fixture.test" });
  assert.equal(r.status, 200);
  assert.equal(r.body, "fixture");
  assert.equal(fx.hits(), 1);
  await p.close();
  await fx.close();
});

test("only ports 80 and 443 are allowed: other ports are refused on both paths and never connected to", async () => {
  const fx = await fixture();
  const p = await proxy({ resolve: toFixture }); // address allowed, default ports (80, 443)
  for (const port of [fx.port, 22, 25, 8080, 8443, 6379, 3128, 3000, 1]) {
    assert.equal((await forward(p.port, `http://anything.test:${port}/`)).status, 403, `forward :${port}`);
    assert.equal(await connect(p.port, `anything.test:${port}`), 403, `connect :${port}`);
  }
  assert.equal(fx.seen(), 0);
  await p.close();
  await fx.close();
});

test("the proxy resolves once per request and connects to that answer (no second lookup to swap in a private address)", async () => {
  const fx = await fixture();
  let lookups = 0;
  const p = await proxy({ resolve: async () => (lookups++, { address: "127.0.0.1", family: 4 }), ports: new Set([fx.port]) });
  assert.equal((await forward(p.port, `http://rebind.test:${fx.port}/`)).status, 200);
  assert.equal(lookups, 1, "one lookup, used for the connection");
  await p.close();
  await fx.close();
});

test("resolvePublicHost: any private answer refuses the name, even beside a public one; only public answers pass", async () => {
  const answer = (...addresses) => async () => addresses.map((a) => ({ address: a, family: a.includes(":") ? 6 : 4 }));
  await assert.rejects(resolvePublicHost("rebind.test", answer("127.0.0.1")), { message: "That address is not allowed" });
  await assert.rejects(resolvePublicHost("mixed.test", answer("93.184.215.14", "10.0.0.5")), { message: "That address is not allowed" });
  await assert.rejects(resolvePublicHost("mapped.test", answer("::ffff:7f00:1")), { message: "That address is not allowed" });
  await assert.rejects(resolvePublicHost("meta.test", answer("::ffff:a9fe:a9fe")), { message: "That address is not allowed" });
  await assert.rejects(resolvePublicHost("v6.test", answer("fd00::5")), { message: "That address is not allowed" });
  assert.deepEqual(await resolvePublicHost("ok.test", answer("93.184.215.14", "2606:2800:21f:cb07:6820:80da:af6b:8b2c")), { address: "93.184.215.14", family: 4 });
  await assert.rejects(resolvePublicHost("gone.test", async () => Promise.reject(new Error("getaddrinfo ENOTFOUND"))), { message: "We couldn't find that site. Check the address." });
});

test("each redirect hop is a fresh request: a redirect to a private fixture is refused and the target is never touched", async () => {
  const target = await fixture();
  const hop = await fixture((req, res) => res.writeHead(302, { location: `http://127.0.0.1:${target.port}/secret` }).end());
  const allowed = new Set([hop.port, target.port]);
  // "a.test" is allowed (stub); everything else goes through the real policy, as in the deployed gateway.
  const p = await proxy({ resolve: (host) => (host === "a.test" ? toFixture() : resolvePublicHost(host)), ports: allowed });
  const first = await forward(p.port, `http://a.test:${hop.port}/`);
  assert.equal(first.status, 302, "the public hop is passed on");
  const second = await forward(p.port, first.headers.location); // what the browser does next
  assert.equal(second.status, 403);
  assert.equal(target.seen(), 0, "the redirect target was never connected to");
  await p.close();
  await hop.close();
  await target.close();
});

test("a site cannot forge the gateway's 'blocked' marker, and the gateway's own refusal carries it", async () => {
  const fx = await fixture((req, res) => res.writeHead(200, { "x-sluicify-blocked": "1", "x-other": "kept" }).end("hi"));
  const p = await proxy({ resolve: toFixture, ports: new Set([fx.port]) });
  const r = await forward(p.port, `http://site.test:${fx.port}/`);
  assert.equal(r.headers["x-sluicify-blocked"], undefined);
  assert.equal(r.headers["x-other"], "kept");
  const blocked = await forward(p.port, "http://127.0.0.1:1/");
  assert.equal(blocked.status, 403);
  await p.close();
  const real = await proxy({ ports: new Set([fx.port]) });
  assert.equal((await forward(real.port, `http://127.0.0.1:${fx.port}/`)).headers["x-sluicify-blocked"], "1");
  await real.close();
  await fx.close();
});

test("malformed and non-http requests are refused without any connection being made", async () => {
  const fx = await fixture();
  const p = await proxy({ resolve: toFixture, ports: new Set([fx.port, 80, 443]) });
  assert.equal((await forward(p.port, "ftp://site.test/")).status, 400);
  assert.equal((await forward(p.port, "https://site.test/")).status, 400, "https travels by CONNECT, not as a plain request");
  assert.equal((await forward(p.port, "/etc/passwd")).status, 400);
  assert.equal((await forward(p.port, `http://user:pw@site.test:${fx.port}/`)).status, 403, "credentials in the address");
  assert.equal(await connect(p.port, "user:pw@site.test:443"), 403);
  assert.equal(fx.seen(), 0);
  await p.close();
  await fx.close();
});

test("one endless response is cut off at the per-connection byte ceiling", async () => {
  const fx = await fixture((req, res) => {
    res.writeHead(200);
    const chunk = Buffer.alloc(16 * 1024, 120);
    const tick = setInterval(() => (res.destroyed ? clearInterval(tick) : res.write(chunk)), 1);
  });
  const ceiling = 200_000;
  const p = await proxy({ resolve: toFixture, ports: new Set([fx.port]), maxBytes: ceiling });
  const received = await new Promise((resolve) => {
    let bytes = 0;
    const req = http.request({ host: "127.0.0.1", port: p.port, method: "GET", path: `http://endless.test:${fx.port}/` });
    req.on("response", (res) => {
      res.on("data", (c) => (bytes += c.length));
      res.on("close", () => resolve(bytes));
      res.on("error", () => resolve(bytes));
    });
    req.on("error", () => resolve(bytes));
    req.end();
    setTimeout(() => resolve(-1), 5000);
  });
  assert.ok(received >= 0, "the connection was closed by the gateway");
  assert.ok(received <= ceiling + 64 * 1024, `received ${received} bytes against a ${ceiling} ceiling`);
  await p.close();
  await fx.close();
});

test("the gateway limits how many connections it will hold", async () => {
  const p = await proxy({ maxConnections: 7 });
  assert.equal(p.server.maxConnections, 7);
  const deployed = createEgressProxy();
  assert.ok(deployed.maxConnections > 0 && deployed.maxConnections <= 1024, "bounded by default");
  deployed.close();
  await p.close();
});
