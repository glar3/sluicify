export const config = {
  port: Number(process.env.PORT ?? 3000),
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
};
