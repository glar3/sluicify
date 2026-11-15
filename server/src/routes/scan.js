import { Router } from "express";
import { validateUrl } from "../middleware/validateUrl.js";
import { browserScan } from "../scanner/browserScan.js";
import { groupEntries } from "../analysis/categorize.js";
import { redactHeaders, redactUrl } from "../analysis/redact.js";
import { trackerInfo } from "../analysis/trackers.js";
import { siteOf } from "../analysis/site.js";
import { gradePage } from "../analysis/grade.js";
import { summarizeCookies } from "../analysis/cookies.js";
import { createScanCache } from "../scanCache.js";
import { config } from "../config.js";

const router = Router();
const cache = createScanCache({ ttlMs: config.cacheTtlSeconds * 1000 });

// The stored result for this request, unless the visitor asked for a fresh scan.
// The rate limiter uses this too, so cache hits don't count against the day's scans.
export const cachedFor = (body) => (body?.fresh ? null : cache.get(body?.url));

router.post("/scan", (request, response, next) => {
  const hit = cachedFor(request.body);
  if (!hit) return next();
  console.log(JSON.stringify({ event: "scan_cached", host: new URL(hit.url).hostname, ip: request.ip }));
  response.json({ ...hit, cached: true });
});

router.post("/scan", validateUrl, async (request, response, next) => {
  const started = Date.now();
  const host = request.targetUrl.hostname;
  try {
    const { entries: raw, finalUrl, screenshot, cookies: rawCookies } = await browserScan(request.targetUrl);
    // Compare against the final page, so a redirect to a sister domain isn't "third party".
    const site = siteOf(finalUrl.startsWith("http") ? finalUrl : request.targetUrl.href);
    const cookies = summarizeCookies(rawCookies, site);
    const entries = raw.map((entry) => {
      const tracker = trackerInfo(entry.url, site);
      return {
        ...entry,
        url: redactUrl(entry.url),
        headers: redactHeaders(entry.headers),
        thirdParty: siteOf(entry.url) !== site,
        tracker: tracker?.name ?? null,
        trackerCategory: tracker?.category ?? null,
        trackerCloaked: tracker?.cloaked ?? false,
      };
    });
    // One line per scan for monitoring. Host only: full URLs can carry tokens.
    console.log(JSON.stringify({ event: "scan", host, ms: Date.now() - started, requests: entries.length, ip: request.ip }));
    const result = {
      url: redactUrl(request.targetUrl.href),
      finalUrl: redactUrl(finalUrl),
      scannedAt: new Date().toISOString(),
      total: entries.length,
      report: gradePage(entries, cookies),
      screenshot,
      cookies,
      groups: groupEntries(entries),
    };
    cache.set(request.targetUrl.href, result);
    response.json(result);
  } catch (err) {
    console.log(JSON.stringify({ event: "scan_failed", host, ms: Date.now() - started, error: err.message, ip: request.ip }));
    next(err);
  }
});

export default router;
