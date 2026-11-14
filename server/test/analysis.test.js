import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize } from "../src/analysis/categorize.js";
import { trackerFor } from "../src/analysis/trackers.js";
import { detectConsentTool } from "../src/analysis/consent.js";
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

test("consent tools are found by domain and by self-hosted URL shapes", () => {
  const at = (...urls) => detectConsentTool(urls.map((url) => ({ url })));
  assert.equal(at("https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"), "OneTrust");
  assert.equal(at("https://cookies-data.onetrust.io/cfw/cmp/v1/session"), "OneTrust");
  assert.equal(at("https://edition.cnn.com/wbdotp/consent/3d9a6f21-8e47-43f8-8d58-d86150f3e92b/01a15a17-c12e-7a4c-b2c5-f2cc33708600/x.json"), "OneTrust");
  assert.equal(at("https://sourcepoint.theguardian.com/wrapper/v2/messages?env=prod"), "Sourcepoint");
  assert.equal(at("https://sp-spiegel-de.spiegel.de/consent/tcfv2/vendor-list/categories"), "Sourcepoint");
  assert.equal(at("https://cmp.lemonde.fr/js/lemonde-en.min.js"), "Self-hosted");
  assert.equal(at("https://example.com/", "https://example.com/app.js"), null);
});
