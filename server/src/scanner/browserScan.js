import { chromium } from "playwright";
import { assertPublicUrl } from "../middleware/validateUrl.js";
import { config } from "../config.js";
import { withScanSlot } from "./scanSlots.js";

export function browserScan(targetUrl) {
  return withScanSlot(() => runScan(targetUrl));
}

async function runScan(targetUrl) {
  const browser = await chromium.launch({ channel: "chrome" });
  const deadline = setTimeout(
    () => browser.close().catch(() => {}),
    config.scanTimeoutMs + 15000,
  );

  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      // service workers fetch outside context.route, which would skip the SSRF check
      serviceWorkers: "block",
      userAgent: "Sluicify/0.1 (+https://github.com/glar3/sluicify)",
      viewport: { width: 1280, height: 720 },
    });

    // Re-check every request the page makes so it can't reach private addresses.
    // ponytail: redirect hops inside Chromium bypass route(); pin DNS via a proxy if that matters.
    await context.route("**/*", async (route) => {
      const url = route.request().url();
      if (url.startsWith("data:") || url.startsWith("blob:")) {
        return route.continue();
      }
      try {
        await assertPublicUrl(url);
      } catch {
        return route.abort("blockedbyclient");
      }
      return route.continue();
    });

    const page = await context.newPage();
    const entries = new Map();

    page.on("request", (req) => {
      if (entries.size >= config.maxEntriesPerScan) return;
      entries.set(req, {
        url: req.url(),
        method: req.method(),
        type: req.resourceType(),
        status: null,
        contentType: null,
        headers: req.headers(),
      });
    });

    page.on("response", (res) => {
      const entry = entries.get(res.request());
      if (entry) {
        entry.status = res.status();
        entry.contentType = res.headers()["content-type"] ?? null;
      }
    });

    try {
      await page.goto(targetUrl.href, {
        waitUntil: "domcontentloaded",
        timeout: config.scanTimeoutMs,
      });
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(5000);
    } catch {
      // Navigation timeout/failure: still return whatever was captured.
    }

    return [...entries.values()];
  } finally {
    clearTimeout(deadline);
    await browser.close().catch(() => {});
  }
}
