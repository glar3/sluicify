import { readFileSync } from "node:fs";

// Tracker data from DuckDuckGo Tracker Radar (CC BY-NC-SA 4.0), rebuilt with
// `node scripts/update-trackers.js`. Shape: see that script.
const ddg = JSON.parse(readFileSync(new URL("./ddg-trackers.json", import.meta.url), "utf8"));

// Our own friendlier names, which win over DuckDuckGo's ("Meta Pixel" rather
// than "Facebook"). Matched with subdomains.
export const TRACKERS = {
  "google-analytics.com": "Google Analytics",
  "googletagmanager.com": "Google Tag Manager",
  "doubleclick.net": "Google Ads (DoubleClick)",
  "googlesyndication.com": "Google AdSense",
  "googleadservices.com": "Google Ads",
  "facebook.net": "Meta Pixel",
  "hotjar.com": "Hotjar",
  "segment.io": "Segment",
  "segment.com": "Segment",
  "mixpanel.com": "Mixpanel",
  "amplitude.com": "Amplitude",
  "heapanalytics.com": "Heap",
  "fullstory.com": "FullStory",
  "clarity.ms": "Microsoft Clarity",
  "bat.bing.com": "Microsoft Ads",
  "scorecardresearch.com": "Comscore",
  "quantserve.com": "Quantcast",
  "chartbeat.com": "Chartbeat",
  "chartbeat.net": "Chartbeat",
  "cloudflareinsights.com": "Cloudflare Web Analytics",
  "plausible.io": "Plausible Analytics",
  "nr-data.net": "New Relic",
  "ads-twitter.com": "X (Twitter) Ads",
  "analytics.tiktok.com": "TikTok Pixel",
  "snap.licdn.com": "LinkedIn Insight",
  "px.ads.linkedin.com": "LinkedIn Ads",
  "ct.pinterest.com": "Pinterest Tag",
  "criteo.com": "Criteo",
  "criteo.net": "Criteo",
  "taboola.com": "Taboola",
  "outbrain.com": "Outbrain",
  "adnxs.com": "Xandr (Microsoft)",
};

// "a.b.example.co.uk" -> a.b.example.co.uk, b.example.co.uk, example.co.uk, co.uk
function* withParents(hostname) {
  const labels = hostname.toLowerCase().split(".");
  for (let i = 0; i < labels.length - 1; i++) yield labels.slice(i).join(".");
}

function lookup(map, hostname) {
  for (const candidate of withParents(hostname)) {
    if (Object.hasOwn(map, candidate)) return [candidate, map[candidate]];
  }
  return null;
}

// Which company owns a host, as an index into ddg.entities (or null).
function ownerOf(hostname) {
  for (const candidate of withParents(hostname)) {
    if (Object.hasOwn(ddg.domains, candidate)) return ddg.domains[candidate];
    if (Object.hasOwn(ddg.trackers, candidate)) return ddg.trackers[candidate][0];
  }
  return null;
}

const compiled = new Map();
function rulesFor(domain, rules) {
  if (!compiled.has(domain)) {
    compiled.set(
      domain,
      rules.flatMap(([source, block]) => {
        try {
          return [[new RegExp(source), block]];
        } catch {
          return []; // skip a rule this engine can't parse
        }
      }),
    );
  }
  return compiled.get(domain);
}

/**
 * Is this request a tracker on a page from `pageSite` (its registrable domain)?
 * Returns { name, category, cloaked } or null.
 * - Requests to the page's own company are never trackers.
 * - DuckDuckGo's per-URL rules decide for domains that are only partly tracking.
 * - `cloaked`: a first-party subdomain that is really a tracker (CNAME).
 */
export function trackerInfo(url, pageSite) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  let host = parsed.hostname;
  let testUrl = url.slice(0, 2048);
  const cloakedTarget = ddg.cnames[host];
  if (cloakedTarget) {
    testUrl = testUrl.replace(host, cloakedTarget);
    host = cloakedTarget;
  }

  const ours = lookup(TRACKERS, host)?.[1] ?? null;
  const hit = lookup(ddg.trackers, host);
  if (!ours && !hit) return null;

  const pageOwner = pageSite ? ownerOf(pageSite) : null;
  if (pageOwner != null && ownerOf(host) === pageOwner) return null;

  if (!hit) return { name: ours, category: "tracking", cloaked: Boolean(cloakedTarget) };

  const [domain, [, name, category, blockByDefault, rules]] = hit;
  let tracking = Boolean(blockByDefault);
  if (rules) {
    const match = rulesFor(domain, rules).find(([re]) => re.test(testUrl));
    if (match) tracking = Boolean(match[1]);
  }
  if (!tracking && !ours) return null;
  return { name: ours ?? name, category, cloaked: Boolean(cloakedTarget) };
}

// Name only, ignoring which page it's on (kept for simple checks).
export const trackerFor = (hostname) => trackerInfo(`https://${hostname}/`, null)?.name ?? null;

export const TRACKER_DATA_ATTRIBUTION = ddg.attribution;
