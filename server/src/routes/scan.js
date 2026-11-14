import { Router } from "express";
import { validateUrl } from "../middleware/validateUrl.js";
import { browserScan } from "../scanner/browserScan.js";
import { groupEntries } from "../analysis/categorize.js";
import { redactHeaders, redactUrl } from "../analysis/redact.js";
import { trackerFor } from "../analysis/trackers.js";
import { getDomain } from "tldts";

// Registrable domain via the public suffix list ("bbc.co.uk", not "co.uk").
const siteOf = (url) => getDomain(url) ?? new URL(url).hostname;

const router = Router();

router.post("/scan", validateUrl, async (request, response, next) => {
  const started = Date.now();
  const host = request.targetUrl.hostname;
  try {
    const raw = await browserScan(request.targetUrl);
    const site = siteOf(request.targetUrl.href);
    const entries = raw.map((entry) => ({
      ...entry,
      url: redactUrl(entry.url),
      headers: redactHeaders(entry.headers),
      thirdParty: siteOf(entry.url) !== site,
      tracker: trackerFor(new URL(entry.url).hostname),
    }));
    // One line per scan for monitoring. Host only: full URLs can carry tokens.
    console.log(JSON.stringify({ event: "scan", host, ms: Date.now() - started, requests: entries.length, ip: request.ip }));
    response.json({
      url: redactUrl(request.targetUrl.href),
      scannedAt: new Date().toISOString(),
      total: entries.length,
      groups: groupEntries(entries),
    });
  } catch (err) {
    console.log(JSON.stringify({ event: "scan_failed", host, ms: Date.now() - started, error: err.message, ip: request.ip }));
    next(err);
  }
});

export default router;
