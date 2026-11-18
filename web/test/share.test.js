import { test } from "node:test";
import assert from "node:assert/strict";
import { choiceFor, durationOptions, hoursLabel, hoursOf, hoursProblem, lifetime } from "../src/components/share/logic.js";
import { emptyFilters, nameProblem, queryOf, titleOf } from "../src/components/account/libraryLogic.js";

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
