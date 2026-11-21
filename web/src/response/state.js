// What the Response tab says for one request. Pure functions (tested without a browser).
//
// The server's report for a scan (GET /api/scans/:id/responses) says what happened to the scan's capture as a whole, which
// scripts and stylesheets were kept (items), and which were seen but not kept (requests, with a reason word). This turns
// that into one plain-English state for the request being inspected. It never implies anything was fetched again.

export const KEPT_TYPES = new Set(["script", "stylesheet"]);
// The scanner never keeps a file whose address is longer than this (CAPTURE_LIMITS.urlChars on the server).
export const URL_LIMIT = 2048;

// Reason words from the scanner and the app -> a sentence for people.
const REASONS = {
  "set-cookie": "The response set a cookie, so it was not kept.",
  "credentials-request": "The request carried cookies or credentials, so the response was not kept.",
  "credentials-response": "The response asked for credentials, so it was not kept.",
  "vary-credentials": "The response varies by cookie or login, so it was not kept.",
  "cache-private-or-no-store": "The server marked the response private or not to be stored, so it was not kept.",
  "served-from-cache": "The browser served it from its cache, so there was nothing to keep as received.",
  "too-large": "The response was larger than the 256 KiB limit for one file.",
  "count-cap": "The scan already kept the most files it may (50).",
  "scan-cap": "The scan already kept the most text it may (2 MiB).",
  quota: "Your saved responses are at the account limit (20 MiB). Delete some, or wait for them to expire.",
  "storage-full": "The test store is full, so nothing more could be kept.",
  deleted: "The scan or account was deleted while it was running.",
  "host-not-allowed": "This address is not one of the test fixtures, so it is never kept.",
  "html-like-content": "It looked like a web page rather than a script or stylesheet, so it was not kept.",
  "non-utf8-charset-declared": "It declared an encoding other than UTF-8, which this build does not keep.",
  "not-valid-utf8-or-lossy-decode": "It was not valid UTF-8 text, so it was not kept.",
  "re-encoded-not-byte-exact": "The browser changed its encoding, so it could not be kept as received.",
  "contains-nul": "It contained binary data, so it was not kept.",
  "binary-or-base64": "It was binary, which this build does not keep.",
  "url-too-long": "Its address is longer than 2048 characters, so it was not kept.",
  empty: "The response was empty.",
  "length-header-mismatch": "Its size did not match what the server said, so it was not kept.",
  "accounting-incomplete": "The scanner could not account for all of its bytes, so it was not kept.",
  "unfinished-endless-or-aborted": "The response did not finish loading, so it was not kept.",
  "no-response": "No complete response was seen for it.",
  failed: "The request failed.",
  redirect: "It redirected elsewhere; the response that followed is the one that can be kept.",
  "not-get": "Only plain GET requests are kept.",
  "status-not-200": "Only successful (200) responses are kept.",
  "mime-not-js-css": "It was not served as JavaScript or CSS.",
  "call-timeout": "The browser did not hand the text over in time.",
  "session-stalled": "The browser was not responding, so nothing more was read.",
  deadline: "The scan ran out of time before it could be read.",
  "capture-error": "Something went wrong while capturing, so nothing was kept.",
  "request-id-reused": "The browser reported it unreliably, so it was not kept.",
  "multiple-responses": "The browser reported it unreliably, so it was not kept.",
  "data-after-finish": "The browser reported it unreliably, so it was not kept.",
  "headers-incomplete": "Its headers could not be confirmed, so it was not kept.",
  "key-unavailable": "The keys that protect saved responses are not available, so nothing was saved.",
  "store-error": "The response store could not be written, so nothing was saved.",
  "chromium-version-not-validated": "Capture is switched off on this browser version until it has been tested.",
  "capture-not-configured": "Capture is not switched on for the scanner.",
  "final-host-not-allowed": "The page ended up somewhere that is not a test fixture, so nothing was kept.",
  "answer-cap": "There was no room left in the scanner's answer.",
  invalid: "It failed the app's own checks, so it was not kept.",
  "scan-gone": "The scan was deleted, so nothing was kept.",
  "scan-not-saved": "The scan itself could not be saved, so nothing was kept.",
  "scanner-off": "The scanner did not capture responses for this scan.",
};
// Real mode (ordinary public sites) words a few reasons differently: there are no test fixtures to talk about.
const REAL_REASONS = {
  "host-not-allowed": "Only ordinary public web addresses (http or https, standard ports) are kept, and this is not one.",
  "final-host-not-allowed": "The page ended up somewhere that is not an ordinary public web address, so nothing was kept.",
  "storage-full": "The response store is full, so nothing more could be kept.",
};

// mode: the deployment's capture mode from /api/config ("synthetic" or "real"); synthetic when not given.
export const reasonText = (reason, mode = "synthetic") => (mode === "real" && REAL_REASONS[reason]) || REASONS[reason] || "It was not kept.";

// Short noun phrases for counts ("set a cookie 1, too large 2")
const SHORT = {
  "set-cookie": "set a cookie",
  "credentials-request": "sent with credentials",
  "cache-private-or-no-store": "private or not to be stored",
  "too-large": "too large",
  "count-cap": "over the file limit",
  "scan-cap": "over the size limit",
  quota: "over your quota",
  "storage-full": "store full",
  "host-not-allowed": "not a test fixture",
  "html-like-content": "looked like a page",
  "non-utf8-charset-declared": "not UTF-8",
  "not-valid-utf8-or-lossy-decode": "not valid UTF-8",
  "unfinished-endless-or-aborted": "never finished",
  "served-from-cache": "from cache",
  "url-too-long": "address too long",
};
export const reasonShort = (reason, mode = "synthetic") =>
  mode === "real" && reason === "host-not-allowed" ? "not a public address" : (SHORT[reason] ?? String(reason).replace(/-/g, " "));

// The server's report, or null while it loads.
// -> { kind, reason?, item?, text }
//   kind: loading | not-requested | not-eligible | captured | skipped | not-observed | disabled | unavailable | expired | deleted
export function responseFor(entry, report, mode = "synthetic") {
  const real = mode === "real";
  if (!report) return { kind: "loading", text: "Looking up what was saved for this scan…" };
  if (!report.requested || report.state === "none") {
    return {
      kind: "not-requested",
      text: real
        ? "Responses were not kept for this scan. Tick the option to keep scripts and styles before you scan to keep them."
        : "Responses were not kept for this scan. Scan a test fixture page with the option on to keep them.",
    };
  }
  const { state, reason } = report;
  if (state === "disabled") return { kind: "disabled", reason, text: `Nothing was kept for this scan. ${reasonText(reason, mode)}` };
  if (state === "unavailable") return { kind: "unavailable", reason, text: reasonText(reason, mode) };
  if (state === "expired") return { kind: "expired", text: "These responses were kept for 24 hours and have expired. They are deleted; the scan itself is unchanged and nothing was fetched again." };
  if (state === "deleted") return { kind: "deleted", text: "The saved responses for this scan were deleted. The scan itself is unchanged." };
  if (!KEPT_TYPES.has(entry.type)) return { kind: "not-eligible", text: real ? "Only scripts and stylesheets can be kept." : "Only scripts and stylesheets can be kept in this test build." };
  const item = (report.items ?? []).find((i) => i.url === entry.url);
  if (item) return { kind: "captured", item, text: "Saved when this scan ran." };
  // A reported address is shortened to the limit, so an over-long one is matched by its start.
  const why = (report.requests ?? []).find((r) => r.url === entry.url || (r.reason === "url-too-long" && entry.url.startsWith(r.url)));
  if (why) return { kind: "skipped", reason: why.reason, text: reasonText(why.reason, mode) };
  return { kind: "not-observed", text: "The scanner did not report this request as a script or stylesheet it could keep, so there is nothing saved for it." };
}

export const languageOf = (item) => (item?.type === "stylesheet" || /css/i.test(item?.mime ?? "") ? "css" : "javascript");

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1024 / 1024).toFixed(2)} MiB`;
}

// "in 23 hours", "in 40 minutes" (the clock is the browser's; the server decides what has expired)
export function expiresIn(expiresAt, now = Date.now()) {
  const ms = expiresAt - now;
  if (ms <= 0) return "expired";
  const m = Math.round(ms / 60000);
  if (m < 90) return `in ${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.round(ms / 3600000);
  return `in ${h} hour${h === 1 ? "" : "s"}`;
}

// Whether to OFFER the opt-in for this typed address (the server decides again, and refuses everything it does not allow).
//   synthetic: one of the announced .test fixture hosts.
//   real: an ordinary web address: http or https, the standard ports, a dotted name or a bracketed IPv6 literal, not
//   localhost. Private IP literals are left to the server, which refuses them with a plain message.
export function offersCapture(responseCapture, normalizedUrl) {
  if (!responseCapture || !normalizedUrl) return false;
  if (responseCapture.mode !== "real") return isFixtureAddress(responseCapture.hosts ?? [], normalizedUrl);
  try {
    const url = new URL(normalizedUrl);
    const host = url.hostname.toLowerCase();
    if (!["http:", "https:"].includes(url.protocol) || !["", "80", "443"].includes(url.port) || url.username || url.password) return false;
    if (host === "localhost" || host.endsWith(".localhost")) return false;
    return host.startsWith("[") || host.includes(".");
  } catch {
    return false;
  }
}

// Whether the typed address is one the test facility may keep responses for (the server decides again, and refuses
// everything else: this only decides whether to SHOW the option).
export function isFixtureAddress(hosts, normalizedUrl) {
  try {
    return Boolean(normalizedUrl) && hosts.includes(new URL(normalizedUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
}
