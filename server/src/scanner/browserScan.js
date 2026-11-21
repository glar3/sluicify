import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { settings } from "./settings.js";
import { captureGate, keepAllowed } from "./captureBoundary.js";
import { skipCounts, startBodyCapture } from "./bodyCapture.js";

// Where Chromium keeps its profile and caches: a scratch directory, never anywhere with data in it.
const HOME = "/tmp/chromium-home";

// Chromium gets this and nothing else from the scanner's own environment. The scanner process holds
// only non-secret settings, but an explicit list means a variable added to the container later
// (a key, a token) can never reach a page's renderer by accident.
export function chromiumEnv() {
  mkdirSync(HOME, { recursive: true });
  return { PATH: "/usr/local/bin:/usr/bin:/bin", HOME, LANG: "C.UTF-8", TZ: "UTC" };
}

// The one place Chromium is started. The sandbox is always on: there is no setting to turn it off,
// and if the host cannot provide it the launch fails (nothing falls back to an unsandboxed browser).
export function launchBrowser() {
  if (!settings.egressProxy) throw new Error("EGRESS_PROXY is not set: refusing to start a browser with direct network access");
  return chromium.launch({
    chromiumSandbox: true,
    env: chromiumEnv(),
    // Playwright also forces loopback through the proxy (<-loopback>). The scanner's network has no
    // other way out, so this is a convenience for Chromium, not the enforcement. WebRTC UDP would
    // skip a proxy, so it is disabled as well.
    proxy: { server: settings.egressProxy },
    args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
  });
}

// signal: aborts a scan whose requester has gone (its browser is closed at once).
// capture: the signed ticket asked for response-text capture. Whether it happens is decided in here (captureGate).
export function browserScan(targetUrl, { signal, capture = false } = {}) {
  return runScan(targetUrl, signal, capture === true);
}

async function runScan(targetUrl, signal, wantBodies) {
  if (signal?.aborted) throw Object.assign(new Error("cancelled"), { name: "AbortError" });
  const browser = await launchBrowser();
  signal?.addEventListener("abort", () => browser.close().catch(() => {}), { once: true });
  const browserDeadlineMs = settings.scanTimeoutMs + 15000;
  const startedAt = Date.now();
  const deadline = setTimeout(
    () => browser.close().catch(() => {}),
    browserDeadlineMs,
  );

  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      userAgent: settings.userAgent,
      viewport: { width: 1280, height: 720 },
    });

    // A scanned page may open popups (window.open): they would load outside the page we
    // record and hold a renderer open, so close any page that isn't the main one.
    let main = null;
    context.on("page", (popup) => {
      if (main && popup !== main) popup.close().catch(() => {});
    });
    const page = await context.newPage();
    main = page;
    const entries = new Map();

    // Response-text capture (fixture test facility, or real mode where this scanner is switched to it). Decided here from
    // this scanner's OWN settings (mode, fixture list, Chromium version), never from the ticket; started before
    // navigation so every request is counted from its start. Nothing about it can fail the scan.
    let bodyCap = null;
    let bodiesStatus = { state: "off", reason: "not-requested", skipped: {} };
    if (wantBodies) {
      const policy = { mode: settings.captureMode, hosts: settings.captureFixtureHosts };
      const gate = captureGate({ requested: true, ...policy, browserVersion: browser.version(), targetHost: targetUrl.hostname, targetUrl: targetUrl.href });
      bodiesStatus = { state: "disabled", reason: gate.ok ? "capture-start-failed" : gate.reason, skipped: {} };
      if (gate.ok) {
        try {
          bodyCap = await startBodyCapture(context, page, { hostAllowed: (u) => keepAllowed(policy, u) });
        } catch {
          bodyCap = null;
        }
      }
    }

    page.on("request", (req) => {
      if (entries.size >= settings.maxEntriesPerScan) return;
      entries.set(req, {
        url: req.url(),
        method: req.method(),
        type: req.resourceType(),
        status: null,
        contentType: null,
        size: null,
        error: null,
        blocked: false,
        headers: req.headers(),
      });
    });

    page.on("requestfailed", (req) => {
      const entry = entries.get(req);
      if (entry) entry.error = req.failure()?.errorText ?? "failed";
    });

    page.on("response", (res) => {
      const entry = entries.get(res.request());
      if (entry) {
        entry.blocked = res.headers()["x-sluicify-blocked"] === "1";
        entry.status = res.status();
        entry.contentType = res.headers()["content-type"] ?? null;
        const length = Number(res.headers()["content-length"]);
        entry.size = Number.isFinite(length) ? length : null;
      }
    });

    try {
      await page.goto(targetUrl.href, {
        waitUntil: "domcontentloaded",
        timeout: settings.scanTimeoutMs,
      });
      // Streaming pages never go idle, so cap this instead of the 30s default.
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(5000);
    } catch {
      // Navigation timeout/failure: still return whatever was captured.
    }

    // Capture ends after the page has settled and before the screenshot, inside what is left of the browser deadline, so a
    // stalled renderer cannot hang the scan: capture's own deadlines (calls 2 s, phase 6 s, detach 1.5 s) are cut to fit.
    let bodies = [];
    if (bodyCap) {
      const left = startedAt + browserDeadlineMs - Date.now() - 6000; // room kept for the detach, screenshot and cookies
      const result = await bodyCap.finish({ budgetMs: left }).catch(() => bodyCap.result);
      const skipped = skipCounts(result);
      // Which scripts and stylesheets were seen but not kept, and why (addresses and reason words only): the viewer's "why".
      const requests = result.skipped.filter((s) => s.type === "Script" || s.type === "Stylesheet").slice(0, 200).map((s) => ({ url: s.url, reason: String(s.reason).split(":")[0].slice(0, 48) }));
      if (keepAllowed({ mode: settings.captureMode, hosts: settings.captureFixtureHosts }, page.url())) {
        bodies = result.bodies;
        bodiesStatus = { state: "captured", reason: null, skipped, requests };
      } else {
        // The page ended up somewhere capture may not keep (not a fixture host, or not a public web address): nothing is kept.
        bodiesStatus = { state: "disabled", reason: "final-host-not-allowed", skipped, requests: [] };
      }
    }

    // finalUrl: where the page ended up after redirects (bbc.co.uk -> bbc.com).
    return {
      bodies,
      bodiesStatus,
      entries: [...entries.values()],
      finalUrl: page.url(),
      screenshot: await captureScreenshot(page),
      videos: await captureVideoThumbs(page),
      // Includes cookies set by JavaScript, not just Set-Cookie headers.
      // Names, domains and flags only: the values are never needed, so they never leave the browser.
      cookies: (await context.cookies().catch(() => [])).map(({ value: _value, ...cookie }) => cookie),
    };
  } finally {
    clearTimeout(deadline);
    await browser.close().catch(() => {});
  }
}

const SCREENSHOT_MAX_BYTES = 200 * 1024;

// What the page looked like when the scan finished (cookie banner and all), as
// a JPEG data URL. Lower quality until it fits; give up quietly if it can't.
async function captureScreenshot(page) {
  for (const quality of [60, 40, 25]) {
    try {
      const jpeg = await page.screenshot({ type: "jpeg", quality, timeout: 5000 });
      if (jpeg.length <= SCREENSHOT_MAX_BYTES) return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    } catch {
      return null; // page crashed or never painted
    }
  }
  return null;
}

const THUMB_MAX = 4;
const THUMB_BYTES = 40 * 1024;
const JPEG_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

// One small still per video the page is actually showing, so the gallery can show something
// besides an icon. The frame is a picture of what is on screen at the end of the scan (never the
// video file) and is shown only in the live result: it is not saved, not shared, not kept.
// Returns [{ src, thumb }]: src is the video's address (a blob: for streams played through
// script), thumb a JPEG data URL under THUMB_BYTES. The page controls what the evaluate
// returns, so it is checked here: type, shape and size.
async function captureVideoThumbs(page) {
  const out = [];
  try {
    const videos = await page.locator("video:visible").all();
    for (const video of videos.slice(0, THUMB_MAX)) {
      try {
        const info = await video.evaluate(
          (v) => {
            if (v.readyState < 2 || v.videoWidth < 80 || v.videoHeight < 45) return null;
            let frame = null;
            try {
              const c = document.createElement("canvas");
              c.width = 320;
              c.height = Math.round((320 * v.videoHeight) / v.videoWidth);
              c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
              frame = c.toDataURL("image/jpeg", 0.5); // throws when the video is cross-origin without CORS
            } catch {
              // fall back to a screenshot of the element
            }
            return { src: String(v.currentSrc || v.src || ""), frame };
          },
          null,
          { timeout: 1500 },
        );
        if (!info) continue;
        let thumb = typeof info.frame === "string" && JPEG_URL.test(info.frame) ? info.frame : null;
        if (!thumb) {
          for (const quality of [40, 20]) {
            const jpeg = await video.screenshot({ type: "jpeg", quality, timeout: 2000 });
            if (jpeg.length <= THUMB_BYTES) {
              thumb = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
              break;
            }
          }
        }
        const head = thumb ? Buffer.from(thumb.slice(23, 31), "base64") : null; // JPEG magic, as for the screenshot
        if (head && head[0] === 0xff && head[1] === 0xd8 && thumb.length <= THUMB_BYTES * 1.4) out.push({ src: info.src.slice(0, 2000), thumb });
      } catch {
        // this video went away or would not paint: skip it
      }
    }
  } catch {
    // page crashed: no thumbnails
  }
  return out;
}
