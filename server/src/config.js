import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Optional public settings, shown to visitors. Invalid values are ignored
// rather than published.
const httpsUrl = (v) => (/^https:\/\/[^\s/]+(\/[^\s]*)?$/i.test(v ?? "") ? v.replace(/\/+$/, "") : null);
const email = (v) => (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v ?? "") ? v : null);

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
  dailyScanLimit: Number(process.env.DAILY_SCAN_LIMIT ?? 10),
  cacheTtlSeconds: Number(process.env.CACHE_TTL_SECONDS ?? 300),
  shareTtlHours: Number(process.env.SHARE_TTL_HOURS ?? 24),
  maxEntriesPerScan: 10000,
  // "chrome" uses an installed Google Chrome; unset uses Playwright's bundled
  // Chromium (the only option on ARM Linux, e.g. Oracle Ampere).
  browserChannel: process.env.BROWSER_CHANNEL || undefined,
  // Number of reverse proxies in front of the app (Cloudflare Tunnel = 1), so
  // rate limits key on the real visitor IP. Keep 0 when nothing is in front.
  trustProxy: Number(process.env.TRUST_PROXY ?? 0),
  // Where the site lives, e.g. https://sluicify.example. Used in the scanner's
  // user agent so site owners can find out who visited. Unset while testing.
  publicUrl: httpsUrl(process.env.PUBLIC_URL),
  // Public contact on the About and Privacy pages. Hidden until set.
  contactEmail: email(process.env.CONTACT_EMAIL),
};

export const userAgent = config.publicUrl ? `Sluicify/0.1 (+${config.publicUrl}/about)` : "Sluicify/0.1";
