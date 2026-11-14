import { test } from "node:test";
import assert from "node:assert/strict";
import { gradePage } from "../src/analysis/grade.js";

const own = (path, extra = {}) => ({ url: `https://example.com/${path}`, status: 200, size: 1000, thirdParty: false, tracker: null, ...extra });
const other = (host, extra = {}) => ({ url: `https://${host}/x.js`, status: 200, size: 1000, thirdParty: true, tracker: null, ...extra });

test("a page that only talks to itself gets an A", () => {
  const r = gradePage([own(""), own("app.js"), own("logo.png")]);
  assert.equal(r.grade, "A");
  assert.equal(r.score, 100);
  assert.equal(r.reasons[0].text, "No known trackers");
  assert.equal(r.reasons[1].tone, "good");
});

test("one tracker and a CDN gives a B", () => {
  const r = gradePage([own(""), other("cdn.jsdelivr.net"), other("www.google-analytics.com", { tracker: "Google Analytics" })]);
  assert.equal(r.score, 88);
  assert.equal(r.grade, "B");
  assert.equal(r.reasons[0].text, "1 tracker loaded before you agreed to anything: Google Analytics");
});

test("subdomains of one site count once", () => {
  const r = gradePage([own(""), other("a.bbci.co.uk"), other("b.bbci.co.uk"), other("static.files.bbci.co.uk")]);
  assert.equal(r.counts.thirdPartySites, 1);
});

test("two trackers and eight other sites gives a C", () => {
  const hosts = ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com", "t1.com", "t2.com"];
  const r = gradePage([own(""), ...hosts.map((h) => other(h, { tracker: h.startsWith("t") ? h : null }))]);
  assert.equal(r.counts.thirdPartySites, 8);
  assert.equal(r.score, 69); // 100 - 19 (trackers) - 12.5 (sites), rounded
  assert.equal(r.grade, "C");
  assert.equal(r.reasons[0].text, "2 trackers loaded before you agreed to anything: t1.com and t2.com");
});

test("lots of trackers, sites and weight gives an F, and deductions are capped", () => {
  const entries = [own("", { size: 12 * 1024 * 1024 })];
  for (let i = 0; i < 20; i++) entries.push(other(`site${i}.com`, { tracker: i < 6 ? `Tracker ${i}` : null }));
  const r = gradePage(entries);
  assert.deepEqual(r.breakdown.map((b) => b.points), [-40, -25, 0, -10]);
  assert.equal(r.score, 25);
  assert.equal(r.grade, "F");
  assert.match(r.reasons[0].text, /6 trackers loaded before you agreed to anything: Tracker 0, Tracker 1 and 4 more/);
});

test("cancelled requests aren't problems; failures and blocks are", () => {
  const r = gradePage([
    own(""),
    own("a", { status: null, error: "net::ERR_ABORTED" }),
    own("b", { status: null, error: "net::ERR_NAME_NOT_RESOLVED" }),
    own("c", { status: 404 }),
    own("d", { status: 403, blocked: true }),
  ]);
  assert.equal(r.counts.problems, 3);
});

test("trackers next to a cookie banner are called out as loading before consent", () => {
  const r = gradePage([own(""), other("cdn.privacy-mgmt.com"), other("sb.scorecardresearch.com", { tracker: "Comscore" })]);
  assert.equal(r.consent.tool, "Sourcepoint");
  assert.equal(r.consent.trackersBeforeConsent, 1);
  assert.equal(r.reasons[0].text, "1 tracker loaded before you answered the cookie banner: Comscore");
  assert.equal(r.reasons[0].tone, "bad");
});

test("a banner with no trackers behind it is praised for waiting", () => {
  const r = gradePage([own(""), other("cdn.cookielaw.org")]);
  assert.equal(r.reasons[0].text, "Waited for consent before tracking (OneTrust)");
  assert.equal(r.reasons[0].tone, "good");
});

test("third-party cookies cost 3 points each, capped at 15", () => {
  const cookie = (domain, thirdParty) => ({ name: "c", domain, thirdParty });
  const page = [own("")];
  const two = gradePage(page, [cookie("example.com", false), cookie("doubleclick.net", true), cookie("adnxs.com", true)]);
  assert.equal(two.score, 94);
  assert.equal(two.reasons.find((r) => r.key === "cookies").text, "Set 3 cookies, 2 by other sites");
  const many = gradePage(page, Array.from({ length: 9 }, (_, i) => cookie(`ad${i}.com`, true)));
  assert.equal(many.breakdown.find((b) => b.key === "cookies").points, -15);
  assert.equal(gradePage(page, []).reasons.find((r) => r.key === "cookies").text, "Set no cookies");
  assert.equal(gradePage(page, [cookie("example.com", false)]).reasons.find((r) => r.key === "cookies").text, "Set 1 cookie, all its own");
});
