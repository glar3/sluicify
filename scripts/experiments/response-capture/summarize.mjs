// V0 EXPERIMENT ONLY. Reads the JSONL from run-all.sh and prints the tables used in the report.
//   node summarize.mjs v0-results.jsonl
import { readFileSync } from "node:fs";

const rows = readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const MB = (n) => (n == null ? "-" : (n / 1048576).toFixed(1));
const key = (r) => `${r.scenario}/${r.arm}${r.opts && Object.keys(r.opts).length ? " " + JSON.stringify(r.opts) : ""}`;
const spread = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? (v.length === 1 ? MB(v[0]) : `${MB(v[0])}..${MB(v[v.length - 1])}`) : "-"; };

console.log("## Container outcome (an OOM kill or non-zero exit is a FAILURE row)");
for (const r of rows) if (r.failed || r.container?.oomKilled || r.container?.exitCode) console.log(`FAIL ${key(r)}: ${r.failed ?? ""} oom=${r.container?.oomKilled} exit=${r.container?.exitCode}`);

console.log("\n## Assertions (candidate mechanism rows)");
let pass = 0, fail = 0;
for (const r of rows.filter((x) => x.checks?.length)) {
  const bad = r.checks.filter((c) => !c.ok);
  pass += r.checks.length - bad.length; fail += bad.length;
  for (const c of bad) console.log(`FAIL ${key(r)}: ${c.name} (${JSON.stringify(c.detail)})`);
}
console.log(`${pass} passed, ${fail} failed`);

console.log("\n## Capture caused no extra request and did not change the scan: counts and entry digest vs the baseline row of the same scenario");
for (const r of rows.filter((x) => x.arm !== "baseline" && x.counts)) {
  const b = rows.find((x) => x.scenario === r.scenario && x.arm === "baseline");
  if (!b) continue;
  const keys = new Set([...Object.keys(b.counts), ...Object.keys(r.counts)]);
  const diff = [...keys].filter((k) => !k.includes(":serve") && b.counts[k] !== r.counts[k]).map((k) => `${k}: ${b.counts[k] ?? 0} -> ${r.counts[k] ?? 0}`);
  const same = b.entriesDigest === r.entriesDigest && b.finalUrl === r.finalUrl;
  console.log(`${key(r).padEnd(52)} counts ${diff.length ? "DIFFER " + diff.join("; ") : "equal"}; entries+finalUrl ${same ? "equal" : "DIFFER (" + b.entries + " vs " + r.entries + ")"}`);
}

console.log("\n## Outcomes (bodies kept / skipped with reasons)");
for (const r of rows.filter((x) => x.capture && !x.opts?.caps?.bufferTotal === false || (x.capture && x.arm.startsWith("capture")))) {
  const reasons = {};
  for (const s of r.capture.skipped) reasons[s.reason] = (reasons[s.reason] ?? 0) + 1;
  console.log(`${key(r).padEnd(52)} kept ${r.capture.bodies.length} (${r.capture.usedBytes} B), getResponseBody calls ${r.capture.getResponseBodyCalls}, skipped ${JSON.stringify(reasons)}`);
}

console.log("\n## Memory, MiB (min..max over repeats). cgroup = container total; node = harness process; browser = sum of chrome process RSS (double counts shared pages); fixture = server process");
const groups = new Map();
for (const r of rows.filter((x) => x.memory)) { const k = key(r); groups.set(k, [...(groups.get(k) ?? []), r]); }
console.log("row".padEnd(48) + "n  cgroupPeak  node.rss  node.arrBuf  node.heap  browserRSS  fixtureRSS  scanMs");
for (const [k, rs] of groups) {
  const f = (fn) => spread(rs.map(fn));
  console.log(`${k.padEnd(48)}${String(rs.length).padEnd(3)}${f((r) => r.memory.cgroupPeak).padEnd(13)}${f((r) => r.memory.nodePeak.rss).padEnd(10)}${f((r) => r.memory.nodePeak.arrayBuffers).padEnd(13)}${f((r) => r.memory.nodePeak.heapUsed).padEnd(11)}${f((r) => r.memory.browserPeakRssSum).padEnd(12)}${f((r) => r.memory.fixturePeakRss).padEnd(12)}${rs.map((r) => r.scanMs).join("/")}`);
}

console.log("\n## Rejected approaches (observations)");
for (const r of rows.filter((x) => x.naive || x.stream || x.pwbody)) console.log(`${key(r)}: ${JSON.stringify(r.naive ?? r.stream ?? r.pwbody)}`);
for (const r of rows.filter((x) => x.arm === "refetch-control" || x.arm === "pwbody")) console.log(`${key(r)} fixture counts: ${JSON.stringify(Object.fromEntries(Object.entries(r.counts).filter(([k]) => !k.includes(":"))))}`);

console.log("\n## Notes");
for (const r of rows) for (const n of r.notes ?? []) console.log(`${key(r)}: ${n}`);
