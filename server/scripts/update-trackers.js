// Rebuild src/analysis/ddg-trackers.json from DuckDuckGo's tracker blocklist.
//
//   node scripts/update-trackers.js            # download the current list
//   node scripts/update-trackers.js tds.json   # or convert a local copy
//
// The data is Tracker Radar by Duck Duck Go, Inc., licensed CC BY-NC-SA 4.0
// (non-commercial, share-alike). The generated file carries the same licence.
import { readFile, writeFile } from "node:fs/promises";

const SOURCE = "https://raw.githubusercontent.com/duckduckgo/tracker-blocklists/main/web/v6/extension-tds.json";
const OUT = new URL("../src/analysis/ddg-trackers.json", import.meta.url);

// DuckDuckGo category -> what we show. First match wins, most specific first.
// Domains with none of these (CDNs, login, payments, chat widgets) aren't trackers.
const CATEGORIES = [
  ["Session Replay", "session recording"],
  ["Malware", "malware"],
  ["Unknown High Risk Behavior", "high-risk tracking"],
  ["Action Pixels", "tracking pixel"], // records what you do (clicks, purchases), not only ads
  ["Advertising", "advertising"],
  ["Ad Motivated Tracking", "advertising"],
  ["Audience Measurement", "audience measurement"],
  ["Analytics", "analytics"],
  ["Third-Party Analytics Marketing", "analytics"],
  ["Social - Share", "social tracking"],
  ["Social Network", "social tracking"],
  ["Tag Manager", "tag manager"],
  ["Ad Fraud", "ad-fraud detection"],
];

function categoryOf(categories = []) {
  return CATEGORIES.find(([ddg]) => categories.includes(ddg))?.[1] ?? null;
}

const raw = process.argv[2]
  ? JSON.parse(await readFile(process.argv[2], "utf8"))
  : await (await fetch(SOURCE)).json();

const entities = [];
const entityIndex = new Map();
const idOf = (name) => {
  if (!entityIndex.has(name)) entityIndex.set(name, entities.push(name) - 1);
  return entityIndex.get(name);
};

const trackers = {};
for (const [domain, t] of Object.entries(raw.trackers)) {
  const category = categoryOf(t.categories);
  const blockByDefault = t.default === "block";
  // Rules: regex on the URL; "ignore" means allowed, anything else means tracking.
  const rules = (t.rules ?? []).map((r) => [r.rule, r.action === "ignore" ? 0 : 1]);
  if (!category && !blockByDefault && !rules.some(([, block]) => block)) continue;
  const owner = t.owner?.name ?? domain;
  const entry = [idOf(owner), t.owner?.displayName ?? owner, category ?? "tracking", blockByDefault ? 1 : 0];
  if (rules.length) entry.push(rules);
  trackers[domain] = entry;
}

// Which company owns a domain (used to skip "trackers" owned by the page's own company).
const domains = Object.fromEntries(Object.entries(raw.domains ?? {}).map(([d, owner]) => [d, idOf(owner)]));

const out = {
  source: SOURCE,
  license: "CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/)",
  attribution: "Tracker data from DuckDuckGo Tracker Radar, (c) Duck Duck Go, Inc.",
  generated: new Date().toISOString(),
  entities,
  trackers,
  domains,
  // First-party subdomains that are really a tracker (CNAME cloaking).
  cnames: raw.cnames ?? {},
};

await writeFile(OUT, JSON.stringify(out) + "\n");
console.log(
  `wrote ${OUT.pathname}: ${Object.keys(trackers).length} trackers, ${entities.length} companies, ` +
    `${Object.keys(domains).length} owned domains, ${Object.keys(out.cnames).length} cnames`,
);
