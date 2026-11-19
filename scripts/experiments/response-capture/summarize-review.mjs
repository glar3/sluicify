// V0 EXPERIMENT ONLY. Prints the review-round tables: node summarize-review.mjs review.jsonl [firstround.jsonl]
// (the optional second file supplies baselines for the scenarios the review round did not re-run)
import { readFileSync } from "node:fs";

const load = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const rows = load(process.argv[2]);
const first = process.argv[3] ? load(process.argv[3]) : [];
const all = [...first.filter((r) => r.arm === "baseline"), ...rows];
const key = (r) => `${r.scenario}/${r.arm}${r.opts && Object.keys(r.opts).length ? " " + JSON.stringify(r.opts) : ""}`;
const MB = (n) => (n == null ? "-" : (n / 1048576).toFixed(1));

console.log("## Container outcome (OOM or non-zero exit is a FAILURE row)");
for (const r of rows) if (r.failed || r.container?.oomKilled || r.container?.exitCode) console.log(`FAIL ${key(r)}: ${r.failed ?? ""} oom=${r.container?.oomKilled} exit=${r.container?.exitCode}`);

console.log("\n## Assertions");
let pass = 0, fail = 0;
for (const r of rows.filter((x) => x.checks?.length)) { const bad = r.checks.filter((c) => !c.ok); pass += r.checks.length - bad.length; fail += bad.length; for (const c of bad) console.log(`FAIL ${key(r)}: ${c.name} (${JSON.stringify(c.detail)})`); }
console.log(`${pass} passed, ${fail} failed`);

console.log("\n## Request counts and scan entries vs baseline (capture arms)");
for (const r of rows.filter((x) => x.arm.startsWith("capture") && x.counts)) {
  const b = all.find((x) => x.scenario === r.scenario && x.arm === "baseline");
  if (!b) { console.log(`${key(r).padEnd(34)} no baseline row`); continue; }
  const keys = new Set([...Object.keys(b.counts), ...Object.keys(r.counts)]);
  const diff = [...keys].filter((k) => !k.includes(":serve") && b.counts[k] !== r.counts[k]).map((k) => `${k}: ${b.counts[k] ?? 0} -> ${r.counts[k] ?? 0}`);
  console.log(`${key(r).padEnd(34)} counts ${diff.length ? "DIFFER " + diff.join("; ") : "equal"}; entries+finalUrl ${b.entriesDigest === r.entriesDigest && b.finalUrl === r.finalUrl ? "equal" : "DIFFER"}`);
}

console.log("\n## Outcomes (capture arm)");
for (const r of rows.filter((x) => x.arm === "capture" && x.capture)) {
  const reasons = {};
  for (const s of r.capture.skipped) reasons[s.reason] = (reasons[s.reason] ?? 0) + 1;
  console.log(`${key(r).padEnd(20)} kept ${String(r.capture.bodies.length).padEnd(3)} (${String(r.capture.usedBytes).padEnd(8)} B) calls ${String(r.capture.getResponseBodyCalls).padEnd(3)} skipped ${JSON.stringify(reasons)}${r.capture.unobservedByCapture?.length ? " UNOBSERVED " + JSON.stringify(r.capture.unobservedByCapture) : ""}`);
}

console.log("\n## Oracle (audit): counted dataReceived bytes vs bytes getResponseBody returned, every finished 200 script/css up to 1 MiB");
let tot = 0, eq = 0, under = 0;
for (const r of rows.filter((x) => x.audit)) {
  const a = r.audit; tot += a.checked; eq += a.equal; under += a.undercount.length;
  console.log(`${key(r).padEnd(20)} checked ${a.checked}, equal ${a.equal}, UNDERCOUNT ${a.undercount.length}${a.undercount.length ? " " + JSON.stringify(a.undercount.slice(0, 3)) : ""}, overcount ${a.overcount.length}${a.overcount.length ? " " + JSON.stringify(a.overcount.slice(0, 3)) : ""}, lossy ${a.lossyOrReencoded.length}, errors ${a.errors.length}${a.errors.length ? " " + JSON.stringify(a.errors.slice(0, 2)) : ""}, over 1 MiB skipped ${a.skippedLarge}`);
}
console.log(`TOTAL checked ${tot}, equal ${eq}, undercount ${under}`);

console.log("\n## Amplification: Node transient memory above idle while repeatedly retrieving 256 KiB bodies (MiB)");
for (const r of rows.filter((x) => x.amplify)) { const p = r.amplify.peakDeltaOverIdle; console.log(`${key(r).padEnd(18)} rss +${MB(p.rss)}, heap +${MB(p.heapUsed)}, external +${MB(p.external)}, arrayBuffers +${MB(p.arrayBuffers)}; per url ${JSON.stringify(r.amplify.per)}`); }

console.log("\n## Memory (MiB) min..max: cgroup peak, harness Node rss, arrayBuffers, heap, Chromium rss sum");
const g = new Map();
for (const r of all.filter((x) => x.memory && ["many", "huge", "gzip"].includes(x.scenario))) g.set(key(r), [...(g.get(key(r)) ?? []), r]);
const sp = (rs, f) => { const v = rs.map(f).sort((a, b) => a - b); return v.length === 1 ? MB(v[0]) : `${MB(v[0])}..${MB(v[v.length - 1])}`; };
for (const [k, rs] of g) console.log(`${k.padEnd(18)} n=${rs.length} cg ${sp(rs, (r) => r.memory.cgroupPeak)} node ${sp(rs, (r) => r.memory.nodePeak.rss)} ab ${sp(rs, (r) => r.memory.nodePeak.arrayBuffers)} heap ${sp(rs, (r) => r.memory.nodePeak.heapUsed)} browser ${sp(rs, (r) => r.memory.browserPeakRssSum)}`);

console.log("\n## Notes");
for (const r of rows) for (const n of r.notes ?? []) console.log(`${key(r)}: ${n.slice(0, 500)}`);
