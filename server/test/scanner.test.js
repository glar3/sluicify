import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { withScanSlot } from "../src/scanner/scanSlots.js";
import { egressProxyPort } from "../src/scanner/egressProxy.js";

test("withScanSlot caps concurrency, queues, then rejects with 503", async () => {
  const limits = { maxConcurrentScans: 2, maxQueueLength: 1 };
  let active = 0;
  let peak = 0;
  const gates = [];
  const job = () =>
    new Promise((resolve) => {
      peak = Math.max(peak, ++active);
      gates.push(() => {
        active--;
        resolve();
      });
    });

  const runs = [1, 2, 3].map(() => withScanSlot(job, limits));
  await assert.rejects(withScanSlot(job, limits), { status: 503 });

  while (gates.length) {
    gates.shift()();
    await new Promise((r) => setImmediate(r));
  }
  await Promise.all(runs);
  assert.equal(peak, 2);

  // Slots are all released afterwards.
  await Promise.all([withScanSlot(async () => {}, limits), withScanSlot(async () => {}, limits)]);
});

function viaProxy(port, options) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, ...options });
    req.on("response", (res) => resolve(res.statusCode));
    req.on("connect", (res, socket) => {
      socket.destroy();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
}

test("egress proxy refuses private destinations", async () => {
  const port = await egressProxyPort();
  assert.equal(await viaProxy(port, { path: "http://127.0.0.1:1/" }), 403);
  assert.equal(await viaProxy(port, { path: "http://169.254.169.254/latest" }), 403);
  assert.equal(await viaProxy(port, { method: "CONNECT", path: "localhost:443" }), 403);
  assert.equal(await viaProxy(port, { method: "CONNECT", path: "[::1]:443" }), 403);
});
