import test from "node:test";
import assert from "node:assert/strict";
import { canSave, nameProblem, presetKey, sharingPatch, wholeNumberProblem } from "../src/components/settings/logic.js";

const FRESH = [[15, "15 min"], [60, "1 hour"], [360, "6 hours"]];

test("a typed number selects the matching preset, anything else selects Custom", () => {
  assert.equal(presetKey("60", FRESH), "60");
  assert.equal(presetKey(60, FRESH), "60");
  assert.equal(presetKey("45", FRESH), "custom");
  assert.equal(presetKey("0", FRESH), "custom", "0 (reuse off) is a custom value");
  assert.equal(presetKey("060", FRESH), "custom", "only the exact number counts");
  assert.equal(presetKey("60.0", FRESH), "custom");
  assert.equal(presetKey("", FRESH), "custom");
});

test("whole numbers within the server's ranges: reuse 0-1440, keep 1-90, share 1-720", () => {
  assert.equal(wholeNumberProblem("0", 0, 1440), null, "0 is allowed for reuse");
  assert.equal(wholeNumberProblem("1440", 0, 1440), null);
  assert.match(wholeNumberProblem("1441", 0, 1440), /0 to 1440/);
  assert.match(wholeNumberProblem("0", 1, 90), /1 to 90/);
  assert.match(wholeNumberProblem("1.5", 1, 90), /whole number/);
  assert.match(wholeNumberProblem("-3", 1, 90), /whole number/);
  assert.match(wholeNumberProblem("1e2", 1, 90), /whole number/);
  assert.match(wholeNumberProblem("", 1, 90, "the number of days"), /Enter the number of days/);
  assert.equal(wholeNumberProblem("720", 1, 720), null);
});

test("display name check mirrors the server's shape rules", () => {
  assert.equal(nameProblem("Keegan"), null);
  assert.equal(nameProblem("  Anne-Marie   O'Neil "), null);
  assert.match(nameProblem("a"), /2 to 40/);
  assert.match(nameProblem("x".repeat(41)), /2 to 40/);
  assert.match(nameProblem("me@example.com"), /letters/);
  assert.match(nameProblem("evil.com"), /web addresses/);
});

test("Save is available only for a valid change that is not already being saved", () => {
  assert.equal(canSave({ dirty: false, problems: [], saving: false }), false, "nothing changed");
  assert.equal(canSave({ dirty: true, problems: ["Use a whole number"], saving: false }), false, "invalid");
  assert.equal(canSave({ dirty: true, problems: [null], saving: true }), false, "already saving");
  assert.equal(canSave({ dirty: true, problems: [null, null], saving: false }), true);
});

test("sharing defaults send only what changed, expiry as settings and the two choices as prefs", () => {
  const base = { hours: "168", screenshot: true, showName: false };
  assert.deepEqual(sharingPatch(base, base), { settings: {}, prefs: {} });
  assert.deepEqual(sharingPatch(base, { ...base, hours: "24" }), { settings: { shareHours: 24 }, prefs: {} });
  assert.deepEqual(sharingPatch(base, { hours: "168", screenshot: false, showName: true }), { settings: {}, prefs: { shareScreenshot: false, shareShowName: true } });
});
