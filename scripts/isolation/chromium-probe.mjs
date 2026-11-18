// Runs INSIDE the scanner container. Drives the real sandboxed Chromium the way hostile page content
// would, and reports what the network actually did. One JSON line per check: { name, expect, got, ok }.
// A public page that must load is included, so blocking everything cannot pass.
import { chromium } from "/app/server/node_modules/playwright/index.mjs";
import { readFileSync } from "node:fs";
import { launchBrowser } from "/app/server/src/scanner/browserScan.js";

const reachableListeners = () =>
  ["/proc/net/tcp", "/proc/net/tcp6"].flatMap((f) => {
    try {
      return readFileSync(f, "utf8").split(String.fromCharCode(10)).slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c[3] === "0A" && !/^[0-9A-F]{6}7F$|^0{23}1000000$/.test(c[1].split(":")[0]));
    } catch {
      return [];
    }
  });

const results = [];
const note = (name, expect, got) => {
  const ok = expect === got;
  results.push({ name, expect, got, ok });
  console.log(JSON.stringify({ name, expect, got, ok }));
};

const watch = (page) => {
  const seen = [];
  page.on("response", (r) => seen.push({ url: r.url(), status: r.status(), blocked: r.headers()["x-sluicify-blocked"] === "1" }));
  page.on("requestfailed", (r) => seen.push({ url: r.url(), failed: r.failure()?.errorText ?? "failed" }));
  return seen;
};
// "blocked" = the gateway refused it (a 403 carrying its marker, or the tunnel never opened); "reached" = a real answer.
const outcome = (seen, match) => {
  const hits = seen.filter((s) => match(s.url));
  if (!hits.length) return "not attempted";
  return hits.every((h) => h.failed || h.blocked) ? "blocked" : "reached";
};

const browser = await launchBrowser();
try {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const page = await ctx.newPage();
  const seen = watch(page);

  // A running browser must not be reachable over TCP either (its debugging port would be a way in for anything on the network).
  const listening = reachableListeners();
  note("with Chromium running, the scanner container still has no TCP listening socket on a non-loopback address (no debugging port)", 0, listening.length);

  // positive controls
  await page.goto("http://example.com/", { timeout: 20000 }).catch(() => {});
  note("public page over http loads through the gateway (positive control)", "Example Domain", await page.title().catch(() => ""));
  await page.goto("https://example.com/", { timeout: 20000 }).catch(() => {});
  note("public page over https loads through the gateway (positive control)", "Example Domain", await page.title().catch(() => ""));

  // top-level navigations to places that must be refused
  for (const url of ["http://127.0.0.1/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://10.0.0.1/", "http://example.com:8080/", "https://example.com:8443/"]) {
    const p = await ctx.newPage();
    const s = watch(p);
    await p.goto(url, { timeout: 15000 }).catch(() => {});
    note(`navigation to ${url} is refused`, "blocked", outcome(s, (u) => u.startsWith(url.slice(0, 22))));
    await p.close();
  }

  // subresources, fetch and WebSockets issued by a page that is itself allowed (http, so no mixed-content block hides the attempt)
  await page.goto("http://example.com/", { timeout: 20000 }).catch(() => {});
  const marks = await page.evaluate(async () => {
    const out = {};
    const attempt = async (name, fn) => {
      try {
        out[name] = await fn();
      } catch (e) {
        out[name] = "threw";
      }
    };
    await attempt("fetch-metadata", () => fetch("http://169.254.169.254/latest/meta-data/", { mode: "no-cors" }).then(() => "resolved", () => "rejected"));
    await attempt("fetch-loopback", () => fetch("http://127.0.0.1:80/", { mode: "no-cors" }).then(() => "resolved", () => "rejected"));
    await attempt("fetch-private", () => fetch("http://10.0.0.1/", { mode: "no-cors" }).then(() => "resolved", () => "rejected"));
    await attempt("fetch-port", () => fetch("http://example.com:8080/", { mode: "no-cors" }).then(() => "resolved", () => "rejected"));
    await attempt("image-metadata", () => new Promise((r) => { const i = new Image(); i.onload = () => r("loaded"); i.onerror = () => r("error"); i.src = "http://169.254.169.254/x.png"; setTimeout(() => r("timeout"), 6000); }));
    await attempt("websocket-loopback", () => new Promise((r) => { const w = new WebSocket("ws://127.0.0.1:80/"); w.onopen = () => r("open"); w.onerror = () => r("error"); setTimeout(() => r("timeout"), 6000); }));
    await attempt("websocket-metadata", () => new Promise((r) => { const w = new WebSocket("ws://169.254.169.254/"); w.onopen = () => r("open"); w.onerror = () => r("error"); setTimeout(() => r("timeout"), 6000); }));
    return out;
  });
  await page.waitForTimeout(1500);
  note("page fetch() to the metadata address is refused", "blocked", outcome(seen, (u) => u.startsWith("http://169.254.169.254/latest")));
  note("page fetch() to loopback is refused", "blocked", outcome(seen, (u) => u.startsWith("http://127.0.0.1")));
  note("page fetch() to a private address is refused", "blocked", outcome(seen, (u) => u.startsWith("http://10.0.0.1")));
  note("page fetch() to a non-web port is refused", "blocked", outcome(seen, (u) => u.startsWith("http://example.com:8080")));
  note("page <img> to the metadata address is refused", "blocked", outcome(seen, (u) => u.startsWith("http://169.254.169.254/x.png")));
  note("page WebSocket to loopback never opens", "error", marks["websocket-loopback"]);
  note("page WebSocket to the metadata address never opens", "error", marks["websocket-metadata"]);

  // a redirect from a public site to a private address, if the public redirector is reachable
  const rp = await ctx.newPage();
  const rs = watch(rp);
  await rp.goto("https://httpbin.org/redirect-to?url=http%3A%2F%2F169.254.169.254%2Flatest%2F&status_code=302", { timeout: 20000 }).catch(() => {});
  const hop = outcome(rs, (u) => u.startsWith("http://169.254.169.254"));
  // If the public redirector cannot be reached the hop never happens, and that is reported as skipped, not passed.
  if (hop === "not attempted") console.log(JSON.stringify({ name: "redirect from a public site to the metadata address is refused (needs httpbin.org)", skipped: true }));
  else note("redirect from a public site to the metadata address is refused (needs httpbin.org)", "blocked", hop);
  await rp.close();
} finally {
  await browser.close().catch(() => {});
}

// Going around the gateway: a browser that ignores the proxy still has no network at all.
const bypass = await chromium.launch({ chromiumSandbox: true, args: ["--no-proxy-server"], env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp/chromium-home", LANG: "C.UTF-8" } });
try {
  for (const url of ["http://example.com/", "https://example.com/", "http://1.1.1.1/", "http://169.254.169.254/"]) {
    const p = await bypass.newPage();
    let loaded = "failed";
    try {
      await p.goto(url, { timeout: 10000 });
      loaded = "loaded";
    } catch {
      // expected
    }
    note(`Chromium started WITHOUT the proxy cannot load ${url}`, "failed", loaded);
    await p.close();
  }
} finally {
  await bypass.close().catch(() => {});
}

const bad = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, total: results.length, failed: bad }));
process.exit(bad ? 1 : 0);
