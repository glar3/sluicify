// Recent scan results, in memory, so asking for the same page again within
// the TTL is instant and doesn't launch a browser or use up the daily limit.
// ponytail: one process, plain Map in insertion order as an LRU; move to a
// shared store if the server ever runs more than one instance.

const MAX = 50; // ~1 MB each with the screenshot

export function createScanCache({ ttlMs, max = MAX, now = Date.now }) {
  const map = new Map();

  // Same page, same key: host case, default port and #fragment don't matter.
  const keyOf = (raw) => {
    try {
      const url = new URL(raw);
      url.hash = "";
      return url.href;
    } catch {
      return null;
    }
  };

  return {
    get(raw) {
      const key = keyOf(raw);
      const hit = key && map.get(key);
      if (!hit) return null;
      if (now() - hit.at > ttlMs) {
        map.delete(key);
        return null;
      }
      map.delete(key); // refresh its place at the young end
      map.set(key, hit);
      return hit.result;
    },
    set(raw, result) {
      const key = keyOf(raw);
      if (!key || ttlMs <= 0) return;
      map.delete(key);
      map.set(key, { at: now(), result });
      while (map.size > max) map.delete(map.keys().next().value);
    },
  };
}
