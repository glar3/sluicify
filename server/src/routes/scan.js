import { Router } from "express";
import rateLimit from "express-rate-limit";
import { ipKey } from "../rateKey.js";
import { validateUrl } from "../middleware/validateUrl.js";
import { groupEntries } from "../analysis/categorize.js";
import { redactHeaders, redactUrl } from "../analysis/redact.js";
import { trackerInfo } from "../analysis/trackers.js";
import { siteOf } from "../analysis/site.js";
import { gradePage } from "../analysis/grade.js";
import { summarizeCookies } from "../analysis/cookies.js";
import { cacheKey, findFresh, saveScan, screenshotDataUrl } from "../store/scans.js";

const DAY = 24 * 60 * 60 * 1000;

// Which request each video still belongs to: a video playing a file by address is that file's
// request; a stream played through script reports a blob: address, so it goes to the page's one
// stream manifest (and to nothing when there are several, rather than guess).
function thumbsByUrl(raw, videos) {
  const out = new Map();
  const manifests = raw.filter((e) => /\.(m3u8|mpd)(\?|$)/i.test(e.url));
  for (const { src, thumb } of videos) {
    const hit = raw.find((e) => e.url === src);
    const target = hit ?? (src.startsWith("blob:") && manifests.length === 1 ? manifests[0] : null);
    if (target && !out.has(target.url)) out.set(target.url, thumb);
  }
  return out;
}

// Raw browser capture → the redacted result the app shows and saves.
export function buildResult(targetUrl, { entries: raw, finalUrl, screenshot, cookies: rawCookies, videos = [] }) {
  // Compare against the final page, so a redirect to a sister domain isn't "third party".
  const site = siteOf(finalUrl.startsWith("http") ? finalUrl : targetUrl.href);
  const cookies = summarizeCookies(rawCookies, site);
  const thumbs = thumbsByUrl(raw, videos);
  const entries = raw.map((entry) => {
    const tracker = trackerInfo(entry.url, site);
    return {
      ...entry,
      ...(thumbs.has(entry.url) ? { thumb: thumbs.get(entry.url) } : {}),
      url: redactUrl(entry.url),
      headers: redactHeaders(entry.headers),
      thirdParty: siteOf(entry.url) !== site,
      tracker: tracker?.name ?? null,
      trackerCategory: tracker?.category ?? null,
      trackerCloaked: tracker?.cloaked ?? false,
    };
  });
  return {
    url: redactUrl(targetUrl.href),
    finalUrl: redactUrl(finalUrl),
    total: entries.length,
    report: gradePage(entries, cookies),
    screenshot,
    cookies,
    groups: groupEntries(entries),
  };
}

// Video stills live only in the response to the scan that took them: the saved copy leaves them
// out, so this puts them back for that one response.
function withThumbs(body, result) {
  const thumbs = new Map(Object.values(result.groups).flat().filter((e) => e.thumb).map((e) => [e.url, e.thumb]));
  if (!thumbs.size) return body;
  const groups = Object.fromEntries(
    Object.entries(body.groups).map(([g, list]) => [g, list.map((e) => (thumbs.has(e.url) ? { ...e, thumb: thumbs.get(e.url) } : e))]),
  );
  return { ...body, groups };
}

// A saved scan as the app receives it, from a scan, a reuse or a reopen.
export function savedResponse(row, extra = {}) {
  return {
    ...JSON.parse(row.snapshot),
    screenshot: screenshotDataUrl(row.screenshot),
    id: row.id,
    scannedAt: new Date(row.captured_at).toISOString(),
    capturedAt: row.captured_at,
    expiresAt: row.expires_at,
    freshUntil: row.captured_at + row.fresh_seconds * 1000,
    saved: true,
    cached: false,
    ...extra,
  };
}

// scanner: (url, { signal }) -> raw capture. In production it is the client for the isolated scanner
// container; without one (or with SCANNING_ENABLED=0) scans are refused and everything else keeps working.
export function scanRoutes({ db, config, now, scanner }) {
  const router = Router();
  const inflight = new Map(); // one scan per account and page at a time; repeats wait for it
  const limited = { error: "Daily scan limit reached, try again tomorrow" };
  const limits = [
    rateLimit({ windowMs: DAY, limit: config.dailyScanLimit, keyGenerator: (req) => ipKey(req.ip), skip: (req) => Boolean(req.user), message: limited }),
    rateLimit({
      windowMs: DAY,
      limit: config.dailyUserScanLimit,
      keyGenerator: (req) => `user:${req.user.id}`,
      skip: (req) => !req.user,
      message: limited,
    }),
    rateLimit({ windowMs: DAY, limit: config.dailyUserScanLimit * 2, keyGenerator: (req) => ipKey(req.ip), skip: (req) => !req.user, message: limited }),
    // Everyone together, so many addresses can't add up to unlimited scans.
    rateLimit({
      windowMs: DAY,
      limit: config.globalDailyScanLimit,
      keyGenerator: () => "everyone",
      message: { error: "Sluicify has reached its daily scan limit. Try again tomorrow." },
    }),
  ];
  const log = (event, fields) => console.log(JSON.stringify({ event, ...fields }));

  router.post(
    "/scan",
    // Signed in, not a rescan: reuse this account's own recent scan. Free.
    (req, res, next) => {
      const { url, rescan } = req.body ?? {};
      if (typeof url !== "string" || (rescan !== undefined && typeof rescan !== "boolean")) {
        return res.status(400).json({ error: "Send { url, rescan? }" });
      }
      const key = req.user && !rescan && cacheKey(url);
      const hit = key && findFresh(db, req.user.id, key, now());
      if (!hit) return next();
      log("scan_reused", { host: new URL(hit.url).hostname, ip: req.ip });
      res.json(savedResponse(hit, { cached: true }));
    },
    // The off switch (and the state when no scanner is configured): refused before it can use up anyone's allowance.
    (req, res, next) =>
      scanner && config.scanner?.enabled !== false
        ? next()
        : res.status(503).json({ error: "Scanning is switched off for now. Your saved reports and shared links still work." }),
    ...limits,
    validateUrl,
    async (req, res, next) => {
      const started = Date.now();
      const host = req.targetUrl.hostname;
      const key = cacheKey(req.targetUrl.href);
      // A signed-out visitor who closes the page frees their place in the queue. Signed-in
      // repeats share one scan, so they don't cancel it.
      const gone = new AbortController();
      if (!req.user) res.on("close", () => !res.writableEnded && gone.abort());
      const run = async () => {
        const result = buildResult(req.targetUrl, await scanner(req.targetUrl, { signal: gone.signal }));
        if (!req.user) return { ...result, scannedAt: new Date(now()).toISOString(), saved: false };
        const row = saveScan(db, req.user.id, { key, result }, now(), config);
        if (row.refused) return { ...result, scannedAt: new Date(now()).toISOString(), saved: false, notSaved: row.refused };
        return withThumbs(savedResponse(row), result);
      };
      try {
        let body;
        if (req.user) {
          const job = `${req.user.id} ${key.toString("hex")}`;
          if (!inflight.has(job)) inflight.set(job, run().finally(() => inflight.delete(job)));
          body = await inflight.get(job);
        } else {
          body = await run();
        }
        // One line per scan for monitoring. Host only: full URLs can carry tokens.
        log("scan", { host, ms: Date.now() - started, requests: body.total, ip: req.ip });
        res.json(body);
      } catch (err) {
        if (gone.signal.aborted) return; // nobody is listening
        // Error text can quote the page address; keep it out of the logs.
        const error = String(err.message).replace(/\b[a-z][a-z\d+.-]*:\/\/\S+/gi, "[url]").slice(0, 300);
        log("scan_failed", { host, ms: Date.now() - started, error, ip: req.ip });
        next(err.status ? err : Object.assign(new Error("Scan failed"), { status: 500 }));
      }
    },
  );

  return router;
}
