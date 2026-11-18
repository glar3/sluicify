import test from "node:test";
import assert from "node:assert/strict";
import { companyPurpose, activeFilterKeys, countEntries, filterEntries, problemKind, samplePoster, scanDelta, withoutThumbs, DEFAULT_FILTERS } from "../src/lib.js";

const e = (over) => ({ url: "https://a.test/x.js", type: "script", group: "script", status: 200, error: null, blocked: false, ...over });

test("problemKind separates HTTP errors from network failures", () => {
  assert.equal(problemKind(e({ status: 404 })), "http");
  assert.equal(problemKind(e({ status: 500 })), "http");
  assert.equal(problemKind(e({ status: null, error: "net::ERR_CONNECTION_REFUSED" })), "network");
  assert.equal(problemKind(e({ blocked: true })), "network");
  assert.equal(problemKind(e({ status: 200 })), null);
  assert.equal(problemKind(e({ status: 301 })), null);
  assert.equal(problemKind(e({ status: null, error: "net::ERR_ABORTED" })), null, "cancelled requests are normal");
});

test("countEntries keeps every group count and both problem counts", () => {
  const c = countEntries([e({}), e({ group: "image", status: 404 }), e({ group: "image", status: null, error: "boom" })]);
  assert.deepEqual(c, { all: 3, http: 1, network: 1, script: 1, image: 2 });
});

test("filterEntries: problemsOnly true, http and network", () => {
  const list = [e({ url: "https://a.test/ok" }), e({ url: "https://a.test/404", status: 404 }), e({ url: "https://a.test/dns", status: null, error: "ERR_NAME_NOT_RESOLVED" })];
  const names = (problemsOnly) => filterEntries(list, { ...DEFAULT_FILTERS, problemsOnly }).map((x) => x.url.split("/").pop());
  assert.deepEqual(names(false), ["ok", "404", "dns"]);
  assert.deepEqual(names(true), ["404", "dns"]);
  assert.deepEqual(names("http"), ["404"]);
  assert.deepEqual(names("network"), ["dns"]);
});

test("sample mode comes from the entry flag, not the host name", () => {
  const img = { type: "image", contentType: "image/jpeg", url: "https://img.example-news.test/harbour-lights-1200.jpg" };
  assert.equal(samplePoster({ ...img, sample: true }), "/sample/harbour.svg");
  assert.equal(samplePoster(img), null, "a real scan of a .test host is not a sample");
});

test("scanDelta words the change", () => {
  assert.equal(scanDelta({ grade: "B", trackers: 3, total: 40 }, { grade: "A", trackers: 1, total: 40 }), "Since the last scan: B to A, 2 fewer trackers.");
  assert.equal(scanDelta({ grade: "A", trackers: 1, total: 4 }, { grade: "A", trackers: 1, total: 4 }), "Since the last scan: no change.");
});

test("video stills are dropped from copies kept in the browser", () => {
  const data = { url: "u", groups: { media: [{ url: "a", thumb: "data:image/jpeg;base64,AA" }, { url: "b" }] } };
  assert.deepEqual(withoutThumbs(data).groups.media, [{ url: "a" }, { url: "b" }]);
  assert.ok(data.groups.media[0].thumb, "the live result keeps its still");
});

test("sort, layout and search do not count as active filters", () => {
  assert.deepEqual(activeFilterKeys({ ...DEFAULT_FILTERS, sort: "size", view: "grid", groupSegments: false, query: "x" }), []);
  assert.deepEqual(activeFilterKeys({ ...DEFAULT_FILTERS, group: "script", thirdOnly: true, domain: "a.test", problemsOnly: "http" }), ["group", "domain", "third", "problems"]);
});

test("companyPurpose rewords known categories, shows others as listed, and never invents one", () => {
  assert.equal(companyPurpose(["analytics"]), "Visitor statistics");
  assert.equal(companyPurpose(["advertising"]), "Advertising");
  assert.equal(companyPurpose(["audience measurement"]), "Audience measurement");
  assert.equal(companyPurpose(["session recording"]), "Session-recording tools");
  assert.equal(companyPurpose(["social tracking"]), "Social tracking");
  assert.equal(companyPurpose(["advertising", "analytics"]), "Advertising, Visitor statistics");
  assert.equal(companyPurpose(["tracking"]), "Tracking, purpose not listed");
  assert.equal(companyPurpose(["embedded content"]), "Embedded content", "unknown categories are shown as given");
  assert.equal(companyPurpose([]), "Purpose not listed");
});
