import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize } from "../src/analysis/categorize.js";
import { trackerFor, trackerInfo } from "../src/analysis/trackers.js";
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
  assert.equal(categorize(entry("https://region1.google-analytics.com/g/collect", { tracker: "Google Analytics" })), "tracker");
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

test("DuckDuckGo data names trackers we didn't list, with a category", () => {
  assert.deepEqual(trackerInfo("https://ad.360yield.com/server_match", "cnn.com"), {
    name: "Improve Digital",
    category: "advertising",
    cloaked: false,
  });
  assert.equal(trackerInfo("https://static.hotjar.com/c/hotjar.js", "example.com").category, "session recording");
  // our own name wins over DuckDuckGo's
  assert.equal(trackerInfo("https://connect.facebook.net/en_US/fbevents.js", "example.com").name, "Meta Pixel");
});

test("CDNs and plain sites aren't trackers", () => {
  assert.equal(trackerInfo("https://cdn.jsdelivr.net/npm/x.js", "example.com"), null);
  assert.equal(trackerInfo("https://example.com/app.js", "example.com"), null);
  assert.equal(trackerInfo("data:image/png;base64,AAAA", "example.com"), null);
});

test("a disguised first-party subdomain (CNAME) is caught", () => {
  const r = trackerInfo("https://trackp.flylax.com/pixel", "flylax.com");
  assert.ok(r, "expected a tracker");
  assert.equal(r.cloaked, true);
});

test("a company's own domains aren't trackers on its own site", () => {
  // facebook.com and its tracking pixel share an owner in the data
  assert.equal(trackerInfo("https://www.facebook.com/tr?id=1", "facebook.com"), null);
});
