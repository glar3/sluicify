export const config = {
  port: Number(process.env.PORT ?? 3000),
  scanTimeoutMs: Number(process.env.SCAN_TIMEOUT_MS ?? 15000),
  maxConcurrentScans: Number(process.env.MAX_CONCURRENT_SCANS ?? 2),
  maxQueueLength: Number(process.env.MAX_QUEUE_LENGTH ?? 20),
  dailyScanLimit: Number(process.env.DAILY_SCAN_LIMIT ?? 10),
  cacheTtlSeconds: Number(process.env.CACHE_TTL_SECONDS ?? 300),
  shareTtlHours: Number(process.env.SHARE_TTL_HOURS ?? 24),
  maxEntriesPerScan: 10000,
};
