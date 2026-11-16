// When each word of a caption is spoken, so the bar can light it up in step
// with the voice. Real timestamps win: drop /narration/<voice>/<clip>.words.json
// next to a clip (an array of { word, start, end } in seconds, one entry per
// word of the caption, e.g. from a forced aligner) and it is used as is.
// Otherwise the start times are estimated from the clip's length.

const COMMA = 3; // pause after , ; : or a dash, in characters of speech
const STOP = 7; // pause after . ! ?

export const splitWords = (text) => text.split(/\s+/).filter(Boolean);

// ponytail: weights letters, not syllables, so it drifts up to ~0.25s on long
// sentences; a .words.json file replaces it with no other change.
export function estimateStarts(words, duration) {
  const cost = words.map((w) => {
    const spoken = w.replace(/[^\p{L}\p{N}]/gu, "").length || 1;
    const pause = /[.!?]["'”)]?$/.test(w) ? STOP : /[,;:—–-]["'”)]?$/.test(w) ? COMMA : 0;
    return spoken + 1 + pause; // +1 for the gap between words
  });
  const unit = duration / cost.reduce((a, b) => a + b, 0);
  let t = 0;
  return cost.map((c) => {
    const start = t;
    t += c * unit;
    return start;
  });
}

// The word being said at time t: the last one that has started, or -1.
export function wordAt(starts, t) {
  let i = -1;
  while (i + 1 < starts.length && starts[i + 1] <= t) i++;
  return i;
}

const valid = (j) =>
  Array.isArray(j) && j.length > 0 && j.every((w) => typeof w?.word === "string" && Number.isFinite(w.start)) ? j.map((w) => w.start) : null;

const cache = new Map(); // url -> Promise<number[] | null>

// Start times from the clip's .words.json, or null when there isn't one.
export function loadStarts(voice, clipId) {
  if (!voice) return Promise.resolve(null);
  const url = `/narration/${encodeURIComponent(voice)}/${encodeURIComponent(clipId)}.words.json`;
  if (!cache.has(url)) {
    cache.set(
      url,
      fetch(url)
        .then((r) => (r.ok ? r.json() : null))
        .then(valid)
        .catch(() => null), // missing, or the app's HTML fallback: estimate instead
    );
  }
  return cache.get(url);
}
