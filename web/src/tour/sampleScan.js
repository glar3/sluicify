// A bundled sample scan for the guided tour: a made-up news site on a .test
// address, with made-up tracker companies, so the tour needs no scan, no quota
// and no third-party content, and implies nothing about any real site or
// company. Shaped exactly like a saved scan response (server/src/routes/scan.js
// savedResponse); the report was produced by the server's own gradePage over
// these entries, so the numbers agree with what a real scan would say.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// "Captured twenty minutes ago", whenever the tour runs.
const CAPTURED = Date.now() - 20 * 60 * 1000;
const days = (n) => Math.floor(CAPTURED / 1000) + n * 86400;

const H0 = { accept: "*/*", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", referer: "https://example-news.test/", "sec-fetch-site": "same-site" };
const H1 = { accept: "*/*", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", referer: "https://example-news.test/", "sec-fetch-site": "cross-site" };
const H2 = { accept: "text/html,application/xhtml+xml", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "sec-fetch-site": "none" };

export const SAMPLE_SCAN = {
  id: "sample",
  sample: true,
  url: "https://example-news.test/",
  finalUrl: "https://example-news.test/",
  total: 25,
  report: {
    grade: "D",
    label: "Heavy tracking",
    score: 44,
    reasons: [
      { key: "trackers", tone: "bad", text: "5 trackers loaded before you agreed to anything: Adnook, Pixelfarm Analytics and 3 more" },
      { key: "thirdParty", tone: "bad", text: "Loads from 6 other sites" },
      { key: "cookies", tone: "bad", text: "Set 7 cookies, 3 by other sites" },
      { key: "size", tone: "neutral", text: "3.5 MB downloaded" },
      { key: "problems", tone: "neutral", text: "1 request failed or blocked" },
    ],
    breakdown: [
      { key: "trackers", label: "Trackers", points: -40, rule: "12 for the first tracker, 7 for each one after, up to 40" },
      { key: "thirdParty", label: "Other sites", points: -7.5, rule: "2.5 for each other site after the first 3, up to 25" },
      { key: "cookies", label: "Third-party cookies", points: -9, rule: "3 for each cookie set by another site, up to 15" },
      { key: "size", label: "Page weight", points: 0, rule: "5 over 5 MB, 10 over 10 MB" },
    ],
    counts: { trackers: 5, thirdPartySites: 6, cookies: 7, thirdPartyCookies: 3, bytes: 3665052, problems: 1 },
    trackers: ["Adnook", "Pixelfarm Analytics", "Bramble Social", "Tallymark", "Loopreel"],
    consent: { tool: null, trackersBeforeConsent: 5 },
  },
  screenshot: null,
  cookies: [
    { name: "nk_uid", domain: "adnook.test", expires: days(390), path: "/", httpOnly: false, secure: true, sameSite: "None", thirdParty: true },
    { name: "pf_vid", domain: "pixelfarm.test", expires: days(395), path: "/", httpOnly: false, secure: true, sameSite: "None", thirdParty: true },
    { name: "tm_seg", domain: "tallymark.test", expires: days(180), path: "/", httpOnly: false, secure: true, sameSite: "None", thirdParty: true },
    { name: "session", domain: "example-news.test", expires: null, path: "/", httpOnly: true, secure: true, sameSite: "Lax", thirdParty: false },
    { name: "region", domain: "example-news.test", expires: days(30), path: "/", httpOnly: false, secure: true, sameSite: "Lax", thirdParty: false },
    { name: "pf_first", domain: "example-news.test", expires: days(730), path: "/", httpOnly: false, secure: true, sameSite: "Lax", thirdParty: false },
    { name: "paywall_count", domain: "example-news.test", expires: days(30), path: "/", httpOnly: false, secure: true, sameSite: "Lax", thirdParty: false },
  ],
  groups: {
    media: [
      { url: "https://video.example-news.test/live/morning-brief/master.m3u8", method: "GET", type: "fetch", status: 200, contentType: "application/vnd.apple.mpegurl", size: 1204, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
    ],
    segment: [
      { url: "https://video.example-news.test/live/morning-brief/720p/segment-00041.ts", method: "GET", type: "media", status: 200, contentType: "video/mp2t", size: 1488320, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
    ],
    api: [
      { url: "https://api.example-news.test/v1/headlines?section=home&limit=20", method: "GET", type: "fetch", status: 200, contentType: "application/json", size: 18342, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://api.example-news.test/v1/weather?city=harbourton", method: "GET", type: "fetch", status: 200, contentType: "application/json", size: 2210, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://api.example-news.test/v1/recommendations?token=%5Bredacted%5D", method: "GET", type: "xhr", status: 200, contentType: "application/json", size: 9876, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
    ],
    script: [
      { url: "https://cdn.example-news.test/assets/app.9b81e0.js", method: "GET", type: "script", status: 200, contentType: "application/javascript", size: 412977, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://cdn.example-news.test/assets/vendor.c03d77.js", method: "GET", type: "script", status: 200, contentType: "application/javascript", size: 688120, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
    ],
    image: [
      { url: "https://img.example-news.test/2026/11/harbour-lights-1200.jpg", method: "GET", type: "image", status: 200, contentType: "image/jpeg", size: 214330, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://img.example-news.test/2026/11/market-stalls-800.webp", method: "GET", type: "image", status: 200, contentType: "image/webp", size: 96412, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://img.example-news.test/2026/11/city-council-800.webp", method: "GET", type: "image", status: 200, contentType: "image/webp", size: 88014, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://img.example-news.test/logos/masthead.svg", method: "GET", type: "image", status: 200, contentType: "image/svg+xml", size: 6120, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://img.example-news.test/2026/11/old-bridge-800.webp", method: "GET", type: "image", status: 404, contentType: "text/html", size: 1840, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://img.example-news.test/video/morning-brief-poster.jpg", method: "GET", type: "image", status: 200, contentType: "image/jpeg", size: 122870, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
    ],
    tracker: [
      { url: "https://ads.adnook.test/tag/v3/loader.js", method: "GET", type: "script", status: 200, contentType: "application/javascript", size: 74512, error: null, blocked: false, thirdParty: true, tracker: "Adnook", trackerCategory: "advertising", trackerCloaked: false, headers: H1 },
      { url: "https://ads.adnook.test/bid?slot=top-banner&site=example-news.test", method: "GET", type: "xhr", status: 200, contentType: "application/json", size: 3408, error: null, blocked: false, thirdParty: true, tracker: "Adnook", trackerCategory: "advertising", trackerCloaked: false, headers: H1 },
      { url: "https://px.pixelfarm.test/pf.js", method: "GET", type: "script", status: 200, contentType: "application/javascript", size: 38211, error: null, blocked: false, thirdParty: true, tracker: "Pixelfarm Analytics", trackerCategory: "analytics", trackerCloaked: false, headers: H1 },
      { url: "https://px.pixelfarm.test/collect?e=pageview&cid=8812", method: "GET", type: "image", status: 200, contentType: "image/gif", size: 43, error: null, blocked: false, thirdParty: true, tracker: "Pixelfarm Analytics", trackerCategory: "analytics", trackerCloaked: false, headers: H1 },
      { url: "https://metrics.example-news.test/p/collect?e=scroll&cid=8812", method: "GET", type: "ping", status: 204, contentType: null, size: 0, error: null, blocked: false, thirdParty: false, tracker: "Pixelfarm Analytics", trackerCategory: "analytics", trackerCloaked: true, headers: H0 },
      { url: "https://widgets.bramble-social.test/embed/share-buttons.js", method: "GET", type: "script", status: 200, contentType: "application/javascript", size: 52990, error: null, blocked: false, thirdParty: true, tracker: "Bramble Social", trackerCategory: "social tracking", trackerCloaked: false, headers: H1 },
      { url: "https://beacon.tallymark.test/b?site=1042&page=home", method: "GET", type: "image", status: 200, contentType: "image/gif", size: 35, error: null, blocked: false, thirdParty: true, tracker: "Tallymark", trackerCategory: "audience measurement", trackerCloaked: false, headers: H1 },
      { url: "https://rec.loopreel.test/recorder.min.js", method: "GET", type: "script", status: 200, contentType: "application/javascript", size: 101447, error: null, blocked: false, thirdParty: true, tracker: "Loopreel", trackerCategory: "session recording", trackerCloaked: false, headers: H1 },
    ],
    page: [
      { url: "https://example-news.test/", method: "GET", type: "document", status: 200, contentType: "text/html; charset=utf-8", size: 84213, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H2 },
    ],
    other: [
      { url: "https://cdn.example-news.test/assets/site.4f2a1c.css", method: "GET", type: "stylesheet", status: 200, contentType: "text/css", size: 61840, error: null, blocked: false, thirdParty: false, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H0 },
      { url: "https://fonts.typeset.test/s/newsreader/v1/regular.woff2", method: "GET", type: "font", status: 200, contentType: "font/woff2", size: 48216, error: null, blocked: false, thirdParty: true, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H1 },
      { url: "https://fonts.typeset.test/s/newsreader/v1/bold.woff2", method: "GET", type: "font", status: 200, contentType: "font/woff2", size: 49502, error: null, blocked: false, thirdParty: true, tracker: null, trackerCategory: null, trackerCloaked: false, headers: H1 },
    ],
  },
  scannedAt: new Date(CAPTURED).toISOString(),
  capturedAt: CAPTURED,
  expiresAt: CAPTURED + 30 * DAY,
  freshUntil: CAPTURED + HOUR,
  saved: true,
  cached: false,
};
