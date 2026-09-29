import { chromium } from "playwright";

const url = process.argv[2];
if (!url) {
  console.error("Usage: node scripts/scan-cli.js <url>");
  process.exit(1);
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      viewport: { width: 1280, height: 720 },
    });
    const page = await context.newPage();

    page.on("request", (request) => {
      const type = request.resourceType();
      const reqUrl = request.url();

      // if (["fetch", "xhr", "media", "other"].includes(type)) {
      //   if (reqUrl.includes(".m3u8")) {
      //     console.log(`\nFound Video Manifest [${type}] => ${reqUrl}\n`);
      //   } else {
      //     // console.log(`[${type}] => ${reqUrl}`);
      //   }
      // }

      console.log(`${type} => ${url}`);
    });

    await page.goto(url, { waitUntil: "domcontentloaded" });

    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(5000);
  } finally {
    await browser.close();
  }
})();
