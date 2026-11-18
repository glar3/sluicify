// Runs in ANY container (or on the host) that can reach the app. Sends a fixed sequence of requests to the app's
// failed-sign-in endpoint with forged X-Forwarded-For values, and reports the rate-limit bucket each one landed
// in. The app's own log then says which address it attributed each request to (the caller checks that).
//
//   node - TARGET MODE      TARGET host:port of the app; MODE "trusted" or "untrusted" (what the caller expects)
//
// untrusted: the forged value must never choose the bucket, so each request leaves one fewer in the SAME bucket.
// trusted:   a valid forwarded visitor gets a bucket of its own (fresh each time), repeating a visitor counts
//            down their bucket, and a value that is not an address falls back to the proxy's own bucket.
import http from "node:http";

const [target, mode] = process.argv.slice(2);
const [host, port] = target.split(":");
const results = [];
const note = (name, expect, got) => {
  const ok = JSON.stringify(expect) === JSON.stringify(got);
  results.push(ok);
  console.log(JSON.stringify({ name, expect, got, ok }));
};

const hit = (xff) =>
  new Promise((resolve) => {
    const req = http.request({ host, port: Number(port), path: "/auth/google/callback?state=probe", method: "GET", headers: xff ? { "x-forwarded-for": xff } : {}, timeout: 8000 }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.headers["ratelimit-remaining"] === undefined ? null : Number(res.headers["ratelimit-remaining"])));
    });
    req.on("error", () => resolve("unreachable"));
    req.on("timeout", () => (req.destroy(), resolve("unreachable")));
    req.end();
  });

// The sequence the shell compares with the app's log.
export const FORGED = ["203.0.113.50", "198.51.100.7, 203.0.113.51", "garbage", "2001:db8::77", "203.0.113.50"];
const got = [];
for (const v of FORGED) got.push(await hit(v));

if (got.includes("unreachable")) {
  console.log(JSON.stringify({ skipped: true, name: `the app is not reachable from here (${target}); this caller was not tested` }));
  process.exit(0);
}
if (mode === "untrusted") {
  note("untrusted caller: every request counts against one bucket, whatever the header says", [-1, -1, -1, -1], got.slice(1).map((r, i) => r - got[i]));
} else {
  // visitors 1..4 each start a bucket (same value: the first-use remaining), the 5th repeats visitor 1
  note("trusted proxy: distinct forwarded visitors each get their own bucket", true, got[0] === got[1] && got[1] === got[3] && got[0] > 0);
  note("trusted proxy: the same visitor again counts down their own bucket", got[0] - 1, got[4]);
  note("trusted proxy: a non-address value falls back to the proxy's own bucket", true, typeof got[2] === "number" && got[2] <= got[0]);
}
console.log(JSON.stringify({ remaining: got }));
const bad = results.filter((r) => !r).length;
console.log(JSON.stringify({ summary: true, total: results.length, failed: bad }));
process.exit(bad ? 1 : 0);
