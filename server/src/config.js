import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { originOf } from "./origin.js";
import { parseTrustedProxies } from "./trustedProxies.js";
import { bodiesProblems, parseBodiesConfig } from "./bodies/config.js";

export { originOf };
const email = (v) => (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v ?? "") ? v : null);

// An OAuth app given as one value: base64url of the JSON the provider hands
// out (Google's download is { web: { client_id, client_secret, ... } }, GitHub's
// is { client_id, client_secret }). Anything unreadable is ignored, with a
// warning that never includes the value.
function oauthApp(name, raw) {
  if (!raw) return {};
  try {
    const json = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const app = json.web ?? json;
    return { clientId: app.client_id, clientSecret: app.client_secret };
  } catch {
    console.error(`${name} isn't base64url-encoded JSON; ignoring it`);
    return {};
  }
}
const googleApp = oauthApp("SLUICIFY_GOOGLE_OAUTH", process.env.SLUICIFY_GOOGLE_OAUTH);
const githubApp = oauthApp("SLUICIFY_GITHUB_OAUTH", process.env.SLUICIFY_GITHUB_OAUTH);

// A whole number of at least 1, or the default: a typo in an environment variable must not turn a
// limit into NaN (which would silently disable it).
const whole = (v, fallback) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fallback);

const dataDir = process.env.DATA_DIR || fileURLToPath(new URL("../data", import.meta.url));

const trustedProxies = parseTrustedProxies(process.env.TRUSTED_PROXIES);
if (trustedProxies.rejected.length) console.error(`TRUSTED_PROXIES: ignoring ${trustedProxies.rejected.length} entry(ies) that are not a single IP or a narrow range`);
if (Number(process.env.TRUST_PROXY) > 0) console.error("TRUST_PROXY (a hop count) is no longer used: set TRUSTED_PROXIES to the tunnel addresses instead");

export const config = {
  port: Number(process.env.PORT ?? 3000),
  // The SQLite database and its backups. In Docker this is the sluicify-data volume.
  dataDir,
  backupDir: process.env.BACKUP_DIR || join(dataDir, "backups"),
  backupKeep: Number(process.env.BACKUP_KEEP ?? 7), // daily copies; 0 turns backups off
  // The decision ledger (deleted accounts and scans, revoked links), kept apart from the database and its backups
  // so a restore cannot undo them. In Docker this is its own volume. Records are kept at least as long as the
  // oldest backup that could still be restored (and never fewer than 60 days).
  ledgerDir: process.env.LEDGER_DIR || join(dataDir, "..", "ledger"),
  ledgerKeepDays: whole(process.env.LEDGER_KEEP_DAYS, 60),
  dbMaxMb: Number(process.env.DB_MAX_MB ?? 2048), // past this, new scans aren't saved
  scanTimeoutMs: whole(process.env.SCAN_TIMEOUT_MS, 15000),
  // One scan at a time until load tests show the host can do more. Raise it with MAX_CONCURRENT_SCANS
  // (docker-compose.yml passes the same variable to the app and the scanner, so they cannot disagree).
  maxConcurrentScans: whole(process.env.MAX_CONCURRENT_SCANS, 1),
  // Scans waiting for the one running slot (the running scan is not counted), and how long one may
  // wait. The route is synchronous: wait + the scan (at most about 60 s, the hard limit in remoteScan)
  // should stay under the ~100 s a Cloudflare-style proxy waits for a response, so 30 s of waiting
  // leaves about 90 s worst case. That is a bound on what we do, not a guarantee about the proxy.
  maxQueueLength: whole(process.env.MAX_QUEUE_LENGTH, 3),
  maxQueueWaitMs: whole(process.env.MAX_QUEUE_WAIT_MS, 30_000),
  dailyScanLimit: Number(process.env.DAILY_SCAN_LIMIT ?? 10), // per IP, signed out
  dailyUserScanLimit: Number(process.env.DAILY_USER_SCAN_LIMIT ?? 30), // per account (and twice that per IP)
  // Every scan from everyone in a day, a cap on cost and abuse however many addresses a visitor
  // has. Rolling and in memory, so a restart resets it. Raise it as the server proves it can cope.
  globalDailyScanLimit: Number(process.env.GLOBAL_DAILY_SCAN_LIMIT ?? 2000),
  maxEntriesPerScan: 10000,
  // Scanning happens in a separate, isolated scanner container, reached over a Unix socket on a
  // volume shared with it alone. SCANNING_ENABLED=0 is the safe off switch (the rollback): scans are
  // refused with a 503 while saved reports, shares and accounts carry on. There is no setting that
  // brings back an in-process browser.
  scanner: {
    enabled: process.env.SCANNING_ENABLED !== "0",
    socket: process.env.SCANNER_SOCKET || "/run/scanner/scan.sock",
    pubKeyFile: process.env.SCANNER_PUBKEY_FILE || "/run/scanner/ticket.pub",
  },
  // Response-text capture: off unless BODY_CAPTURE_MODE is synthetic (.test fixture hosts) or real (built, enabled
  // nowhere), each with its own store and key directories (see bodies/config.js). Nothing in docker-compose.yml turns it on.
  bodies: parseBodiesConfig(process.env),
  // The direct peers (the tunnel containers, by fixed address) allowed to supply the visitor's IP through
  // X-Forwarded-For. Nobody else is believed, however many hops away, so a caller that reaches the app
  // directly cannot pick its own IP for the per-IP limits. Empty (the default) trusts no one.
  trustedProxies: trustedProxies.trusted,
  // Where the site lives, e.g. https://sluicify.example (no path). Sign-in and
  // share links need it; the scanner's user agent names it so site owners can
  // find out who visited. http://localhost:3000 works for local development.
  publicUrl: originOf(process.env.PUBLIC_URL?.replace(/\/+$/, "")),
  // Public contact on the About and Privacy pages. Hidden until set.
  contactEmail: email(process.env.CONTACT_EMAIL),
  // Sign-in apps (docs/devel/accounts-setup.md). A provider without both
  // values isn't offered. The *_URL overrides exist for the test provider.
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || googleApp.clientId,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || googleApp.clientSecret,
    issuer: process.env.GOOGLE_ISSUER_URL || "https://accounts.google.com",
  },
  github: {
    clientId: process.env.GITHUB_CLIENT_ID || githubApp.clientId,
    clientSecret: process.env.GITHUB_CLIENT_SECRET || githubApp.clientSecret,
    baseUrl: process.env.GITHUB_BASE_URL || "https://github.com",
    apiUrl: process.env.GITHUB_API_URL || "https://api.github.com",
  },
};

export const userAgent = config.publicUrl?.startsWith("https:")
  ? `Sluicify/0.1 (+${config.publicUrl}/about)`
  : "Sluicify/0.1";

// Problems that should stop a public site from starting. A public https site needs a contact
// for privacy requests and abuse reports; local development and plain tests are unaffected.
export function startupProblems(cfg) {
  const problems = [];
  if (cfg.publicUrl?.startsWith("https:") && !cfg.contactEmail) {
    problems.push("CONTACT_EMAIL is not set. A public site needs a contact address for privacy requests and abuse reports.");
  }
  problems.push(...bodiesProblems(cfg));
  return problems;
}
