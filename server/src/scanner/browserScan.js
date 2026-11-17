import { chromium } from "playwright";
import { config, userAgent } from "../config.js";
import { egressProxyPort } from "./egressProxy.js";
import { withScanSlot } from "./scanSlots.js";

// signal: aborts a scan whose visitor has left (it leaves the queue, or its browser is closed).
export function browserScan(targetUrl, { signal } = {}) {
  return withScanSlot(() => runScan(targetUrl, signal), config, signal);
}

async function runScan(targetUrl, signal) {
  const port = await egressProxyPort();
  const browser = await chromium.launch({
    channel: config.browserChannel,
    chromiumSandbox: config.chromiumSandbox,
    // Playwright also forces loopback through the proxy (<-loopback>), so
    // nothing skips the SSRF check. WebRTC UDP would bypass it, so disable that.
    proxy: { server: `http://127.0.0.1:${port}` },
    args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
  });
  signal?.addEventListener("abort", () => browser.close().catch(() => {}), { once: true });
  const deadline = setTimeout(
    () => browser.close().catch(() => {}),
    config.scanTimeoutMs + 15000,
  );

  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      userAgent,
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

    page.on("request", (req) => {
      if (entries.size >= config.maxEntriesPerScan) return;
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
        timeout: config.scanTimeoutMs,
      });
      // Streaming pages never go idle, so cap this instead of the 30s default.
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(5000);
    } catch {
      // Navigation timeout/failure: still return whatever was captured.
    }

    // finalUrl: where the page ended up after redirects (bbc.co.uk -> bbc.com).
    return {
      entries: [...entries.values()],
      finalUrl: page.url(),
      screenshot: await captureScreenshot(page),
      // Includes cookies set by JavaScript, not just Set-Cookie headers.
      cookies: await context.cookies().catch(() => []),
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
