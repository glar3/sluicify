// A child process that writes bodies into a shared store, for the cross-process quota race test (bodyStore.test.js).
// Usage: fork(thisFile, [JSON]) with { dir, ringDir, userId, prefix, scans, bytes, limits, globalBytes }.
import { openKeyRing } from "../../src/bodies/keyRing.js";
import { openBodyStore } from "../../src/bodies/store.js";

if (!process.argv[2]) process.exit(0); // picked up by the test runner on its own: nothing to do
const a = JSON.parse(process.argv[2]);
const now = () => a.now; // the parent fixed the clock, so every process agrees which day's key is today's
const ring = openKeyRing({ dir: a.ringDir, now });
const store = openBodyStore({ dir: a.dir, ring, now, limits: a.limits, globalBytes: a.globalBytes });
let saved = 0;
let refused = 0;
for (let i = 0; i < a.scans; i++) {
  const out = store.saveBodies({ userId: a.userId, scanId: `${a.prefix}${i}`.padEnd(22, "x"), bodies: [{ url: "https://fx.test/a.js", type: "script", mime: "application/javascript", text: "a".repeat(a.bytes) }] });
  saved += out.saved.length;
  refused += Object.values(out.skipped).reduce((n, v) => n + v, 0);
}
store.close();
process.send({ saved, refused });
process.exit(0);
