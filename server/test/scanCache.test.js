import { test } from "node:test";
import assert from "node:assert/strict";
import { createScanCache } from "../src/scanCache.js";

test("scan cache serves a repeat until the TTL runs out", () => {
  let t = 0;
  const cache = createScanCache({ ttlMs: 1000, max: 2, now: () => t });
  cache.set("https://Example.com/a#top", { n: 1 });
  assert.deepEqual(cache.get("https://example.com:443/a"), { n: 1 }); // same page, same key
  assert.equal(cache.get("https://example.com/b"), null);
  t = 1001;
  assert.equal(cache.get("https://example.com/a"), null);
});

test("scan cache drops the least recently used past max", () => {
  const cache = createScanCache({ ttlMs: 1000, max: 2 });
  cache.set("https://a.com/", 1);
  cache.set("https://b.com/", 2);
  cache.get("https://a.com/"); // a is now newest
  cache.set("https://c.com/", 3);
  assert.equal(cache.get("https://b.com/"), null);
  assert.equal(cache.get("https://a.com/"), 1);
  assert.equal(cache.get("not a url"), null);
});
