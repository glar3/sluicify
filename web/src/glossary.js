// Plain-language explanations shown next to technical values.

export const GROUP_HELP = {
  all: "Everything the page requested while it loaded.",
  media: "Video and audio the page can play: streams (.m3u8, .mpd) and media files. Click one to watch it here.",
  segment:
    "Small chunks of a video stream. A player downloads them one after another; play the playlist in Media instead.",
  image: "Pictures, icons and logos the page displayed.",
  api: "Data the page fetched in the background, usually JSON for things like search, comments or prices.",
  tracker: "Services that record your visit for analytics or advertising.",
  script: "JavaScript code the page downloaded and ran.",
  page: "HTML documents: the page itself and any embedded frames.",
  other: "Fonts, stylesheets and anything else.",
};

const STATUS = {
  200: "OK: delivered normally",
  201: "Created",
  204: "OK, no content: common for analytics pings",
  206: "Partial content: normal for video, which loads in pieces",
  301: "Moved permanently: redirected elsewhere",
  302: "Redirected (temporary)",
  303: "Redirected",
  304: "Not modified: the browser reused its cached copy",
  307: "Redirected (temporary)",
  308: "Moved permanently",
  400: "Bad request: the server rejected it",
  401: "Needs login",
  403: "Forbidden: the server refused",
  404: "Not found",
  405: "Method not allowed",
  408: "Timed out",
  410: "Gone: removed on purpose",
  429: "Too many requests: rate limited",
  500: "Server error",
  502: "Bad gateway: a server upstream failed",
  503: "Service unavailable",
  504: "Gateway timeout",
};

export function explainStatus(entry) {
  if (entry.blocked) return "Blocked by Sluicify: it pointed at a private network address";
  if (entry.status == null) return entry.error ? explainError(entry.error) : "No response recorded";
  if (STATUS[entry.status]) return STATUS[entry.status];
  if (entry.status < 300) return "Success";
  if (entry.status < 400) return "Redirected";
  if (entry.status < 500) return "Client error: the server refused it";
  return "Server error";
}

const ERRORS = {
  ERR_ABORTED: "Cancelled by the page: normal when a page stops a download it no longer needs",
  ERR_BLOCKED_BY_CLIENT: "Blocked before it was sent",
  ERR_TUNNEL_CONNECTION_FAILED: "Blocked or unreachable: a private address, or the host doesn't exist",
  ERR_NAME_NOT_RESOLVED: "The host name doesn't exist",
  ERR_CONNECTION_REFUSED: "The server refused the connection",
  ERR_CONNECTION_RESET: "The connection was cut off",
  ERR_TIMED_OUT: "Timed out",
  ERR_CONNECTION_TIMED_OUT: "Timed out",
  ERR_FAILED: "Failed",
  ERR_UNSAFE_PORT: "Blocked by the browser: that port isn't allowed for web traffic",
  ERR_BLOCKED_BY_RESPONSE: "Blocked by the site's own security headers",
};

export function explainError(errorText) {
  const code = errorText.replace(/^net::/, "");
  if (code.startsWith("ERR_CERT")) return "Failed: the site's security certificate is invalid";
  return ERRORS[code] ?? `Failed (${code})`;
}

// Why every tracker Sluicify records counts as "before consent".
export const CONSENT_HELP =
  "Sluicify's browser never clicks cookie banners, so every tracker it saw loaded before any consent was given.";

export const COOKIE_HELP =
  "Small files a site stores in your browser. Ones set by other sites (marked with a dot) can follow you from site to site. Values are never shown.";

// "lasts 13 months" / "until you close the browser", relative to the scan.
export function cookieLifetime(expires, scannedAt) {
  if (expires == null) return "until you close the browser";
  const days = (expires * 1000 - new Date(scannedAt).getTime()) / 86_400_000;
  if (days < 0) return "already expired";
  if (days < 1) return "less than a day";
  if (days < 60) return `lasts ${Math.round(days)} day${Math.round(days) === 1 ? "" : "s"}`;
  if (days < 730) return `lasts ${Math.round(days / 30.4)} months`;
  return `lasts ${Math.round(days / 365)} years`;
}

export const TRACKER_CREDIT = "Tracker data: DuckDuckGo Tracker Radar (CC BY-NC-SA 4.0)";
export const TRACKER_CREDIT_URL = "https://github.com/duckduckgo/tracker-radar";

export const TYPE_HELP = {
  document: "Page (HTML)",
  script: "JavaScript",
  stylesheet: "Stylesheet (CSS)",
  image: "Image",
  media: "Audio / video",
  font: "Font",
  xhr: "Background request (XHR)",
  fetch: "Background request (fetch)",
  websocket: "Live connection (WebSocket)",
  eventsource: "Live updates (server-sent events)",
  ping: "Beacon: a one-way ping, often analytics",
  manifest: "App manifest",
  texttrack: "Subtitles",
  other: "Other",
};

export const HEADER_HELP = {
  "user-agent": "Which browser and device made the request",
  referer: "The page the request came from",
  origin: "The site that started the request",
  accept: "What kinds of content the browser will take",
  "accept-language": "The visitor's preferred languages",
  "accept-encoding": "Compression the browser supports",
  cookie: "Stored login/session data: hidden for privacy",
  authorization: "Login credentials: hidden for privacy",
  range: "Asks for only part of a file: used for video",
  "content-type": "Format of the data being sent",
  "content-length": "Size of the data being sent",
  "if-none-match": "Asks the server whether the cached copy is still current",
  "if-modified-since": "Asks the server whether the cached copy is still current",
  "x-requested-with": "Marks the request as made by page code",
  "sec-ch-ua": "Browser brand and version (client hint)",
  "sec-ch-ua-mobile": "Whether the device is a phone (client hint)",
  "sec-ch-ua-platform": "Operating system (client hint)",
  "sec-fetch-site": "Whether the request goes to the same site or another one",
  "sec-fetch-mode": "How the browser is fetching it",
  "sec-fetch-dest": "Where the result will be used",
  "upgrade-insecure-requests": "Asks for the secure (HTTPS) version",
};

const PARAM_HELP = {
  utm_source: "Marketing tag: where the visitor came from",
  utm_medium: "Marketing tag: the channel, like email or ads",
  utm_campaign: "Marketing tag: the campaign name",
  utm_term: "Marketing tag: the search keyword",
  utm_content: "Marketing tag: which ad or link",
  gclid: "Google Ads click ID",
  fbclid: "Facebook click ID",
  msclkid: "Microsoft Ads click ID",
  cid: "Client / visitor ID",
  tid: "Tracking or property ID",
  sid: "Session ID",
  uid: "User ID",
  _ga: "Google Analytics visitor ID",
  v: "Version",
  callback: "Name of a function to call with the result (JSONP)",
};

export const explainParam = (key) => PARAM_HELP[key.toLowerCase()] ?? null;
