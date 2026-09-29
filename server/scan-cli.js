import { chromium } from "playwright";

const inputUrl = process.argv[2];
if (!inputUrl) {
  console.error("Usage: node scan-cli.js <inputUrl>");
  process.exit(1);
}

const browser = await chromium.launch({ channel: "chrome" });
const entries = new Map();
try {
  const context = await browser.newContext({
    acceptDownloads: false,
    userAgent: "Sluicify/0.0.1 (+https://github.com/glar3/sluicify)",
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();

  page.on("request", (request) => {
    entries.set(request, {
      name:
        new URL(request.url()).pathname.split("/").filter(Boolean).pop() ||
        null,
      url: request.url(),
      method: request.method(),
      type: request.resourceType(),
      status: null,
      statusText: null,
      contentType: null,
      date: null,
    });
  });

  page.on("response", (response) => {
    const entry = entries.get(response.request());
    if (!entry) return;

    entry.status = response.status();
    entry.statusText = response.statusText();
    entry.contentType = response.headers("content-type")["content-type"];
    entry.date = response.headers("date").date;

    if (entry.name === "manifest.m3u8") console.log(entry);
  });

  await page.goto(inputUrl, { waitUntil: "domcontentloaded" });

  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(5000);
} finally {
  await browser.close();
}
