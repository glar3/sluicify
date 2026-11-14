import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize } from "../src/analysis/categorize.js";
import { trackerFor } from "../src/analysis/trackers.js";
import { getDomain } from "tldts";

const entry = (url, extra = {}) => ({ url, type: "xhr", contentType: null, ...extra });

test("categorize separates stream segments from playable media", () => {
  assert.equal(categorize(entry("https://cdn.x/v/seg_1.ts", { contentType: "video/mp2t" })), "segment");
  assert.equal(categorize(entry("https://cdn.x/v/seg_1.m4s")), "segment");
  assert.equal(categorize(entry("https://cdn.x/v/index.m3u8")), "media");
  assert.equal(categorize(entry("https://cdn.x/app.ts", { type: "script", contentType: "application/javascript" })), "script");
});

test("trackers are named, including subdomains", () => {
  assert.equal(trackerFor("www.google-analytics.com"), "Google Analytics");
  assert.equal(trackerFor("connect.facebook.net"), "Meta Pixel");
  assert.equal(trackerFor("example.com"), null);
  assert.equal(categorize(entry("https://region1.google-analytics.com/g/collect")), "tracker");
});

test("public suffix list gives the real site for third-party checks", () => {
  assert.equal(getDomain("https://static.files.bbci.co.uk/x.js"), "bbci.co.uk");
  assert.equal(getDomain("https://www.bbc.co.uk/"), "bbc.co.uk");
  assert.notEqual(getDomain("https://evil.co.uk/"), getDomain("https://www.bbc.co.uk/"));
});
