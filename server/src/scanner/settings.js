import { originOf } from "../origin.js";
import { parseFixtureHosts, parseScannerCaptureMode } from "./captureBoundary.js";

// Everything the scanner reads from its environment. It never imports the app's config.js: that
// file reads sign-in secrets, and the scanner container is not given any (or the database, or the
// app's address). The few values here are not secret.

const whole = (v, fallback) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fallback);
const publicUrl = originOf(process.env.PUBLIC_URL?.replace(/\/+$/, ""));

export const settings = {
  socket: process.env.SCANNER_SOCKET || "/run/scanner/scan.sock",
  // The app's PUBLIC ticket key (the scanner can check tickets with it, never make one).
  pubKeyFile: process.env.SCANNER_PUBKEY_FILE || "/run/scanner/ticket.pub",
  // The only thing Chromium may talk to: the egress gateway (a different container).
  egressProxy: process.env.EGRESS_PROXY || "",
  scanTimeoutMs: whole(process.env.SCAN_TIMEOUT_MS, 15000),
  maxConcurrentScans: whole(process.env.MAX_CONCURRENT_SCANS, 1),
  maxEntriesPerScan: 10000,
  // The scanner's OWN list of fixture hosts (names under the reserved .test domain) where response-text capture may
  // run. Unset everywhere that matters: with no list, capture cannot happen whatever a ticket asks. Entries that are
  // not .test names are dropped (the scanner never runs capture on them).
  captureFixtureHosts: parseFixtureHosts(process.env.BODY_CAPTURE_FIXTURE_HOSTS).hosts,
  // The scanner's OWN switch for capture on real sites: "real" only when this variable says exactly that. It is a
  // different variable from the app's BODY_CAPTURE_MODE, so one line in one environment never turns on both sides.
  // Unset everywhere (docker-compose.yml does not mention it). Off, the fixture list above is the only thing that counts.
  captureMode: parseScannerCaptureMode(process.env.BODY_CAPTURE_SCANNER_MODE),
  userAgent: publicUrl?.startsWith("https:") ? `Sluicify/0.1 (+${publicUrl}/about)` : "Sluicify/0.1",
};
