import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Optional public settings, shown to visitors. Invalid values are ignored
// rather than published.
// The site's own origin: https, or http on localhost for development. Sign-in
// callbacks and share links are built from it, never from the Host header.
export function originOf(v) {
  try {
    const url = new URL(v);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}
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

const dataDir = process.env.DATA_DIR || fileURLToPath(new URL("../data", import.meta.url));

export const config = {
  port: Number(process.env.PORT ?? 3000),
  // The SQLite database and its backups. In Docker this is the sluicify-data volume.
  dataDir,
  backupDir: process.env.BACKUP_DIR || join(dataDir, "backups"),
  backupKeep: Number(process.env.BACKUP_KEEP ?? 7), // daily copies; 0 turns backups off
  dbMaxMb: Number(process.env.DB_MAX_MB ?? 2048), // past this, new scans aren't saved
  scanTimeoutMs: Number(process.env.SCAN_TIMEOUT_MS ?? 15000),
  maxConcurrentScans: Number(process.env.MAX_CONCURRENT_SCANS ?? 2),
  maxQueueLength: Number(process.env.MAX_QUEUE_LENGTH ?? 20),
  dailyScanLimit: Number(process.env.DAILY_SCAN_LIMIT ?? 10), // per IP, signed out
  dailyUserScanLimit: Number(process.env.DAILY_USER_SCAN_LIMIT ?? 30), // per account (and twice that per IP)
  // Every scan from everyone in a day, a cap on cost and abuse however many addresses a visitor
  // has. Rolling and in memory, so a restart resets it. Raise it as the server proves it can cope.
  globalDailyScanLimit: Number(process.env.GLOBAL_DAILY_SCAN_LIMIT ?? 2000),
  maxEntriesPerScan: 10000,
  // "chrome" uses an installed Google Chrome; unset uses Playwright's bundled
  // Chromium (the only option on ARM Linux, e.g. Oracle Ampere).
  browserChannel: process.env.BROWSER_CHANNEL || undefined,
  // Chromium's own sandbox. Playwright turns it off by default (--no-sandbox). Inside Docker it
  // needs Playwright's seccomp profile (security_opt in docker-compose.yml), or every scan fails
  // with "No usable sandbox". Set CHROMIUM_SANDBOX=1 once that profile is in place.
  chromiumSandbox: process.env.CHROMIUM_SANDBOX === "1",
  // Number of reverse proxies in front of the app (Cloudflare Tunnel = 1), so
  // rate limits key on the real visitor IP. Keep 0 when nothing is in front.
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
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
  return problems;
}
