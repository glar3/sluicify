import { isBlockedLiteralHost, parseTarget } from "../middleware/validateUrl.js";

// The boundary around response-text capture. Shared by the scanner and the app, so it lives in scanner/ (the scanner
// image copies only scanner/, middleware/ and origin.js).
//
// There are two modes, and both are off unless BOTH the app and the scanner are switched on, each in its own environment:
//
//   FIXTURE (the default when capture is asked for; the V1a test facility). Capture can only see names that can never
//   resolve on the public internet:
//   - FIXTURE HOSTS are hostnames under the reserved `.test` top-level domain (RFC 6761). Not IP literals, not
//     `localhost`, not wildcards, not any public name. A configuration that lists anything else is refused.
//   - A body is kept only if the page's final host AND that body's own request host are fixture hosts, so a
//     fixture page that pulls a script from a real CDN never keeps the CDN's bytes.
//
//   REAL (built, off everywhere; turning it on is a separate decision behind the release gates in
//   docs/devel/plans/response-capture-poc.md). The app needs BODY_CAPTURE_MODE=real and the scanner needs its own
//   BODY_CAPTURE_SCANNER_MODE=real. A body or a final page is kept only if its address is an ordinary public web address:
//   http or https, port 80 or 443, no credentials in the URL, not an IP literal in a private or special range, not
//   localhost, a single-label name, or a special-use or private-network name (.local, .internal, .home.arpa, .invalid,
//   .onion). The browser reached it through the egress gateway, which already refused anything
//   private; this is a second check that needs no DNS. Every credential, cookie and cache exclusion in bodyCapture.js
//   applies unchanged.
//
// In both modes:
//   - The scanner decides from its OWN settings. The app's signed ticket can ask for capture but cannot choose the mode,
//     widen the fixture list or turn capture on in a scanner that is not switched on.
//   - Capture refuses to run on a Chromium build that has not passed the V0 fixture matrix (an exact version).

export const CAPTURE_LIMITS = {
  bodyBytes: 256 * 1024, // counted (wire-side) bytes per body; decoding can grow a body to at most 3x (see the design doc)
  scanBytes: 2 * 1024 * 1024, // counted bytes per scan
  bodies: 50, // bodies per scan
  tracked: 2000, // request records kept while capturing (state stays bounded)
  urlChars: 2048, // stored per record (a data: URL can be megabytes)
};

// Exact Chromium versions that passed the V0 fixture matrix. There is no override.
export const VALIDATED_CHROMIUM = new Set(["153.0.8010.12"]);

const MAX_HOSTS = 8;
// one or more labels, then ".test"
const FIXTURE_HOST = /^(?=.{6,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+test$/;

// "a.test, b.test" -> { hosts: Set, rejected: [entries that are not fixture hostnames] }
export function parseFixtureHosts(text) {
  const hosts = new Set();
  const rejected = [];
  for (const raw of String(text ?? "").split(/[,\s]+/).filter(Boolean)) {
    const host = raw.toLowerCase();
    if (FIXTURE_HOST.test(host) && hosts.size < MAX_HOSTS) hosts.add(host);
    else rejected.push(raw.slice(0, 80));
  }
  return { hosts, rejected };
}

export const isFixtureHost = (hosts, hostname) => typeof hostname === "string" && hosts.has(hostname.toLowerCase().replace(/\.$/, ""));
export const hostOfUrl = (raw) => {
  try {
    return new URL(raw).hostname;
  } catch {
    return null;
  }
};

// The scanner's own mode: "real" only for exactly that word, anything else (unset, a typo) is the fixture default.
export const parseScannerCaptureMode = (text) => (String(text ?? "").trim().toLowerCase() === "real" ? "real" : "fixture");

// Names that only mean something on a private network or are reserved never to be public (RFC 6761, RFC 6762, RFC 8375,
// RFC 7686, and ICANN's .internal). The gateway's DNS check is the main guard; this is the second one.
const SPECIAL_USE = [".localhost", ".local", ".internal", ".home.arpa", ".invalid", ".onion"];

// Real mode: may text from this address be kept? An ordinary public web address only (see the header).
export function isRealCaptureUrl(raw) {
  let url;
  try {
    url = parseTarget(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || isBlockedLiteralHost(host)) return false;
  if (host === "localhost" || SPECIAL_USE.some((s) => host.endsWith(s))) return false;
  if (!host.startsWith("[") && !host.includes(".")) return false; // a single-label name only resolves on a private network
  return true;
}

// May text from this address be kept, in this mode? The one rule the scanner (per request, and for the final page) and
// the app (for every body it is handed) both apply.
export const keepAllowed = ({ mode, hosts }, raw) => (mode === "real" ? isRealCaptureUrl(raw) : isFixtureHost(hosts ?? new Set(), hostOfUrl(raw)));

// Whether the scanner may capture for this job. { ok:true } or { ok:false, reason }.
// `requested` comes from the signed ticket; everything else is the scanner's own knowledge.
export function captureGate({ requested, mode = "fixture", hosts, browserVersion, targetHost, targetUrl }) {
  if (!requested) return { ok: false, reason: "not-requested" };
  if (mode === "real") {
    if (!isRealCaptureUrl(targetUrl)) return { ok: false, reason: "host-not-allowed" };
  } else {
    if (!hosts || hosts.size === 0) return { ok: false, reason: "capture-not-configured" };
    if (!isFixtureHost(hosts, targetHost)) return { ok: false, reason: "host-not-allowed" };
  }
  if (!VALIDATED_CHROMIUM.has(browserVersion)) return { ok: false, reason: "chromium-version-not-validated" };
  return { ok: true };
}
