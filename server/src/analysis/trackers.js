// Domain (matched with its subdomains) -> who runs it.
// Grow this as new trackers turn up in scans.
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

export function trackerFor(hostname) {
  for (const [domain, name] of Object.entries(TRACKERS)) {
    if (hostname === domain || hostname.endsWith("." + domain)) return name;
  }
  return null;
}
