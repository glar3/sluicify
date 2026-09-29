import { chromium } from "playwright";
import { assertPublicUrl } from "../middleware/validateUrl.js";
import { config } from "../config.js";

const BLOCKED_TYPES = new Set(["image", "font", "stylesheet", "media"]);

export async function browserScan(targetUrl) {
  const browser = await chromium.launch({ channel: "chrome" });
  const deadline = setTimeout(
    () => browser.close().catch(() => {}),
    config.scanTimeoutMs + 5000,
  );

  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      permissions: [],
    });
    const page = await context.newPage();
    const entries = new Map();

    await context.route("**/*", async (route) => {
      const request = route.request();
      const type = request.resourceType();
      const { protocol } = new URL(request.url());

      if (protocol === "data:" || protocol === "blob:") return route.continue();

      // recheck EVERY request that the page makes
      try {
        await assertPublicUrl(request.url());
      } catch {
        return route.abort("blockedbyclient");
      }

      return BLOCKED_TYPES.has(type) ? route.abort() : route.continue();
    });

    page.on("request", (request) => {
      if (entries.size >= config.maxEntriesPerScan) return;
      entries.set(request, {
        url: request.url(),
        method: request.method(),
        type: request.resourceType(),
        status: null,
        contentType: null,
        headers: request.headers(),
      });
    });

    page.on("response", (response) => {
      const entry = entries.get(response.request());
      if (entry) {
        entry.status = response.status();
        entry.contentType = response.headers()["content-type"] ?? null;
      }
    });

    try {
      await page.goto(targetUrl.href, {
        waitUntil: "networkidle",
        timeout: config.scanTimeoutMs,
      });
    } catch {
      //sdasdgdgd
    }

    await page.waitForTimeout(1500);

    return [...entries.values()];
  } finally {
    clearTimeout(deadline);
    await browser.close().catch(() => {});
  }
}
