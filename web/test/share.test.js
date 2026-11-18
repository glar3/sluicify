import { test } from "node:test";
import assert from "node:assert/strict";
import { choiceFor, durationOptions, hoursLabel, hoursOf, hoursProblem, lifetime } from "../src/components/share/logic.js";
import { dateProblem, emptyFilters, emptyKind, emptyShareFilters, filterShares, linkTitle, nameProblem, queryOf, sectionsOf, titleOf } from "../src/components/account/libraryLogic.js";
import { placeMenu } from "../src/components/menuPlacement.js";

test("durations: common choices, the account default when different, and Custom last", () => {
  assert.deepEqual(durationOptions(168).map((o) => o.value), ["1", "24", "168", "720", "custom"]);
  assert.deepEqual(durationOptions(48).map((o) => o.value), ["1", "24", "48", "168", "720", "custom"]);
  assert.equal(durationOptions(168, { keep: "Keep current" })[0].value, "keep");
  assert.equal(hoursLabel(48), "2 days");
  assert.equal(hoursLabel(36), "36 hours");
  assert.equal(hoursLabel(1), "1 hour");
});

test("hours: a listed choice, a valid custom number, keep (nothing sent), or not usable yet", () => {
  assert.equal(hoursOf({ choice: "24", custom: "" }), 24);
  assert.equal(hoursOf({ choice: "custom", custom: "36" }), 36);
  assert.equal(hoursOf({ choice: "keep", custom: "" }), undefined);
  assert.equal(hoursOf({ choice: "custom", custom: "0" }), null);
  assert.equal(hoursOf({ choice: "custom", custom: "721" }), null);
  assert.equal(hoursOf({ choice: "custom", custom: "1.5" }), null);
  assert.ok(hoursProblem({ choice: "custom", custom: "" }));
  assert.equal(hoursProblem({ choice: "168", custom: "abc" }), null, "custom text only matters when Custom is chosen");
  assert.deepEqual(choiceFor(168, 168), { choice: "168", custom: "168" });
  assert.deepEqual(choiceFor(36, 168), { choice: "custom", custom: "36" });
});

test("a link never ends after its scan is deleted", () => {
  const now = 1_000_000;
  assert.deepEqual(lifetime(1, now + 10 * 3600_000, now), { endsAt: now + 3600_000, clamped: false });
  assert.deepEqual(lifetime(720, now + 2 * 3600_000, now), { endsAt: now + 2 * 3600_000, clamped: true });
});

test("library: the server query leaves out empty filters and covers whole local days", () => {
  assert.deepEqual(queryOf({ ...emptyFilters, q: "  espn " }, 30), { q: "espn", host: "", group: "", sharing: "", from: "", to: "", sort: "", offset: 0, limit: 30 });
  const q = queryOf({ ...emptyFilters, from: "2026-11-02", to: "2026-11-02", sharing: true, sort: "oldest" });
  assert.equal(q.sharing, "active");
  assert.equal(q.sort, "oldest");
  assert.equal(q.to - q.from, 24 * 3600_000 - 1);
});

test("library: names are optional text up to the limit, and the title falls back to the website", () => {
  assert.equal(nameProblem("   ", { optional: true }), null);
  assert.ok(nameProblem("   "));
  assert.ok(nameProblem("x".repeat(81)));
  assert.equal(nameProblem("x".repeat(80)), null);
  assert.ok(nameProblem("a\u0007b"));
  assert.equal(titleOf({ name: "Basketball event", url: "https://www.dailymotion.com/v" }), "Basketball event");
  assert.equal(titleOf({ name: null, url: "https://www.dailymotion.com/v" }), "dailymotion.com");
});

test("date range: To earlier than From is a problem, empty or equal bounds are not", () => {
  assert.ok(dateProblem("2026-11-20", "2026-11-10"));
  assert.equal(dateProblem("2026-11-10", "2026-11-10"), null);
  assert.equal(dateProblem("", "2026-11-10"), null);
  assert.equal(dateProblem("2026-11-10", ""), null);
  assert.equal(dateProblem("", ""), null);
});

test("empty states: no scans at all, an empty group, and filters that hide scans are told apart", () => {
  assert.equal(emptyKind({ all: 3, total: 2, filters: emptyFilters }), null);
  assert.equal(emptyKind({ all: 0, total: 0, filters: emptyFilters }), "none");
  assert.equal(emptyKind({ all: 3, total: 0, filters: { ...emptyFilters, group: "g1" } }), "group");
  assert.equal(emptyKind({ all: 3, total: 0, filters: { ...emptyFilters, group: "g1", q: "x" } }), "match");
  assert.equal(emptyKind({ all: 3, total: 0, filters: { ...emptyFilters, from: "2026-01-01" } }), "match");
  assert.equal(emptyKind({ all: 3, total: 0, filters: { ...emptyShareFilters, scan: "s1" } }), "match");
});

test("sections: Ungrouped first, groups after, empty groups hidden only while filtering", () => {
  const groups = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  const items = [{ id: 1, g: "b" }, { id: 2, g: null }];
  const names = (filtering) => sectionsOf(items, groups, filtering, (r) => r.g).map((s) => `${s.name}:${s.rows.length}`);
  assert.deepEqual(names(false), ["Ungrouped:1", "A:0", "B:1"]);
  assert.deepEqual(names(true), ["Ungrouped:1", "B:1"]);
  assert.equal(sectionsOf([{ id: 1, g: null }], [], false, (r) => r.g)[0].named, false, "no groups: one plain list");
  assert.deepEqual(sectionsOf([], [], false, (r) => r.g), [], "nothing to show");
});

const link = (over) => ({ id: "x", scanId: "s1", scanUrl: "https://www.youtube.com/watch", scanName: null, scanGroupId: null, name: null, url: "https://sluicify.test/s#AbCd", status: "active", createdAt: 1000, expiresAt: 5000, ...over });

test("share links: titles fall back from the private name to the scan name to the domain", () => {
  assert.equal(linkTitle(link({ name: "For security review", scanName: "Scan" })), "For security review");
  assert.equal(linkTitle(link({ scanName: "My scan" })), "My scan");
  assert.equal(linkTitle(link()), "youtube.com");
});

test("share links: search covers link names, scan names, websites and addresses; filters combine", () => {
  const list = [
    link({ id: "1", name: "For security review", createdAt: 3000 }),
    link({ id: "2", scanName: "Basketball", scanId: "s2", scanGroupId: "g1", scanUrl: "https://espn.com/a", url: "https://sluicify.test/s#ZZZZ", createdAt: 2000 }),
    link({ id: "3", status: "revoked", createdAt: 1000 }),
  ];
  const ids = (f) => filterShares(list, { ...emptyShareFilters, ...f }, 1500).map((s) => s.id);
  assert.deepEqual(ids({ q: "SECURITY" }), ["1"]);
  assert.deepEqual(ids({ q: "basket" }), ["2"]);
  assert.deepEqual(ids({ q: "espn.com" }), ["2"]);
  assert.deepEqual(ids({ q: "s#zzzz" }), ["2"]);
  assert.deepEqual(ids({ group: "g1" }), ["2"]);
  assert.deepEqual(ids({ group: "none" }), ["1", "3"]);
  assert.deepEqual(ids({ scan: "s1" }), ["1", "3"]);
  assert.deepEqual(ids({ status: "revoked" }), ["3"]);
  assert.deepEqual(ids({ sort: "oldest" }), ["3", "2", "1"]);
  assert.deepEqual(ids({ expires: "24h" }), ["1", "2"], "expiry windows only count active links ending soon (not the stopped one)");
  assert.deepEqual(ids({ host: "espn.com", status: "active" }), ["2"]);
});

test("menu placement: below by default, flipped above near the bottom, shifted at the edges, capped on short screens", () => {
  const view = { left: 0, top: 0, width: 400, height: 700 };
  const size = { width: 200, height: 225 };
  const at = (trigger, v = view, s = size, align = "end") => placeMenu({ trigger, view: v, size: s, align });
  const mid = at({ left: 300, right: 340, top: 100, bottom: 140 });
  assert.equal(mid.flipped, false);
  assert.equal(mid.top, 146);
  assert.equal(mid.left, 140);
  const low = at({ left: 300, right: 340, top: 620, bottom: 660 });
  assert.equal(low.flipped, true, "no room below, more above");
  assert.equal(low.top + low.height + 6, 620);
  const edge = at({ left: 2, right: 42, top: 100, bottom: 140 });
  assert.equal(edge.left, 8, "kept inside the left edge");
  const wide = at({ left: 390, right: 398, top: 100, bottom: 140 }, view, size, "start");
  assert.equal(wide.left + wide.width, 392, "kept inside the right edge");
  const short = at({ left: 300, right: 340, top: 100, bottom: 140 }, { ...view, height: 260 });
  assert.ok(short.scrolls && short.height < size.height, "taller than the room: capped, scrolls inside");
  assert.ok(short.top >= 8 && short.top + short.height <= 260 - 8, "and still inside the screen");
  assert.equal(at({ left: 0, right: 40, top: 10, bottom: 50 }, { ...view, width: 150 }).width, 134, "narrower than the screen");
});
