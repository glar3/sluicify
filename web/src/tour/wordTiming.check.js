// Self-check for the word timing estimate: `node src/tour/wordTiming.check.js` from web/.
import assert from "node:assert/strict";
import { estimateStarts, splitWords, wordAt } from "./wordTiming.js";

const words = splitWords("Hi. I'm here, so listen  now.");
const starts = estimateStarts(words, 10);
assert.equal(words.length, 6);
assert.equal(starts[0], 0);
assert.ok(starts.every((s, i) => i === 0 || s > starts[i - 1]), "starts only go forward");
assert.ok(starts.at(-1) < 10, "the last word starts before the clip ends");
// A full stop holds longer than a plain gap: "Hi." (2 letters) takes longer than "so" (2 letters).
assert.ok(starts[1] - starts[0] > starts[4] - starts[3]);
assert.equal(wordAt(starts, -1), -1);
assert.equal(wordAt(starts, 0), 0);
assert.equal(wordAt(starts, starts[3]), 3);
assert.equal(wordAt(starts, 99), words.length - 1);
console.log("wordTiming ok");
