// V0 EXPERIMENT ONLY. Runs ONE scenario with ONE arm inside a disposable container (run-container.sh) and prints one
// line:  RESULT {json}.  Synthetic fixtures only, served from loopback inside the same container (`--network none`).
//
//   node run.mjs <scenario> <arm> [optionsJson]
//
// arms:   baseline        the scan flow with no capture (the cost the page itself causes)
//         capture         candidate mechanism, bodies fetched as each request finishes (capture.mjs)
//         capture-late    candidate mechanism, bodies fetched only after load
//         capture-late-clear  capture-late, with the browser cache cleared before the fetch (forces "body no longer available")
//         capture-detach  capture, but the CDP session is torn down mid-scan (failure must not change the scan)
//         capture-throw   capture, but a handler throws (failure must not change the scan)
//         naive           getResponseBody on every finished response, then truncate (the approach NOT to take)
//         stream          Network.streamResourceContent on every response (measures transport volume)
//         pwbody          Playwright response.body() on every response (observation: does it refetch?)
//         refetch-control a deliberate page fetch() of the same URL (proves the request counter works)
import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import { startCapture } from "./capture.mjs";

const PW = process.env.PW_ENTRY ?? new URL("../../../server/node_modules/playwright/index.mjs", import.meta.url).href;
const { chromium } = await import(PW.startsWith("/") ? pathToFileURL(PW).href : PW);
const [, , scenario, arm = "baseline", optsJson = "{}"] = process.argv;
const opts = JSON.parse(optsJson);
const PORT = 8080;
const BASE = `http://127.0.0.1:${PORT}`;
const MiB = 1024 * 1024;
const sha = (s) => createHash("sha256").update(s).digest("hex");

const SCENARIOS = {
  ident: { path: "/page/ident", settle: 1500 },
  oversize: { path: "/page/oversize", settle: 1500 },
  huge: { path: "/page/huge", settle: 3000 },
  gzip: { path: "/page/gzip", settle: 3000 },
  cl: { path: "/page/cl", settle: 2000 },
  many: { path: "/page/many", settle: 3000 },
  lines: { path: "/page/lines", settle: 1500 },
  evict: { path: "/page/evict", settle: 1500, caps: { bufferTotal: 300 * 1024 } },
  redirect: { path: "/page/redirect", settle: 1500 },
  empty: { path: "/page/empty", settle: 1500 },
  text: { path: "/page/text", settle: 1500 },
  endless: { path: "/page/endless", settle: 8000, gotoTimeout: 6000 },
  busy: { path: "/page/busy", settle: 2500 },
  elig: { path: "/page/elig", settle: 2000 },
  cookie: { path: "/page/cookie", settle: 1500 },
  refetch: { path: "/page/refetch", settle: 1500 },
};
const sc = SCENARIOS[scenario];
if (!sc) { console.error("unknown scenario", scenario, Object.keys(SCENARIOS).join(",")); process.exit(2); }
const caps = { ...(sc.caps ?? {}), ...(opts.caps ?? {}) };

// ---------- fixture server as a child process; its memory is measured separately
const fx = spawn(process.execPath, [fileURLToPath(new URL("./fixtures.mjs", import.meta.url)), String(PORT)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((res, rej) => { fx.stdout.on("data", (d) => String(d).includes("READY") && res()); fx.on("exit", () => rej(new Error("fixture exited"))); setTimeout(() => rej(new Error("fixture start timeout")), 8000); });
const fxGet = (p) => fetch(BASE + p).then((r) => r.json());

// ---------- memory sampling (Linux container): cgroup, Node, browser processes, fixture process
const rd = (f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
const kb = (txt, key) => Number((new RegExp(`^${key}:\\s+(\\d+) kB`, "m").exec(txt) ?? [])[1] ?? 0) * 1024;
const peaks = { node: { rss: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }, browserRss: 0, browserAnon: 0, fixtureRss: 0, cgroupCurrent: 0, samples: 0, series: [] };
function browserProcs() {
  let rss = 0, anon = 0;
  for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    const comm = rd(`/proc/${pid}/comm`).trim();
    if (!/chrom|headless/i.test(comm)) continue;
    const st = rd(`/proc/${pid}/status`);
    rss += kb(st, "VmRSS"); anon += kb(st, "RssAnon");
  }
  return { rss, anon };
}
let tick = 0;
function sample() {
  const m = process.memoryUsage();
  for (const k of Object.keys(peaks.node)) peaks.node[k] = Math.max(peaks.node[k], m[k]);
  const cg = Number(rd("/sys/fs/cgroup/memory.current")) || 0;
  peaks.cgroupCurrent = Math.max(peaks.cgroupCurrent, cg);
  if (tick++ % 4 === 0) {
    const b = browserProcs();
    peaks.browserRss = Math.max(peaks.browserRss, b.rss); peaks.browserAnon = Math.max(peaks.browserAnon, b.anon);
    peaks.fixtureRss = Math.max(peaks.fixtureRss, kb(rd(`/proc/${fx.pid}/status`), "VmRSS"));
    if (tick % 20 === 1) peaks.series.push({ t: Date.now() - T0, node: m.rss, ext: m.external, ab: m.arrayBuffers, browser: b.rss, cg });
  }
  peaks.samples++;
}
const T0 = Date.now();
const sampler = setInterval(sample, 20);

// ---------- the scan flow (the same events browserScan.js records), with capture arms attached
const env = { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/tmp/chromium-home", LANG: "C.UTF-8", TZ: "UTC" };
const browser = await chromium.launch({ chromiumSandbox: true, env });
const killer = setTimeout(() => browser.close().catch(() => {}), 40000);
const out = { scenario, arm, opts, chromium: browser.version(), checks: [], notes: [] };
const check = (name, ok, detail) => out.checks.push({ name, ok: !!ok, ...(detail === undefined ? {} : { detail }) });
let capResult = null, cap = null, extra = {};
try {
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: "block", viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const entries = new Map();
  page.on("request", (req) => entries.set(req, { url: req.url(), method: req.method(), type: req.resourceType(), status: null, error: null }));
  page.on("requestfailed", (req) => { const e = entries.get(req); if (e) e.error = req.failure()?.errorText ?? "failed"; });
  page.on("response", (res) => { const e = entries.get(res.request()); if (e) e.status = res.status(); });

  if (arm === "capture" || arm === "capture-detach" || arm === "capture-throw") cap = await startCapture(context, page, { caps, mode: "on-finished", injectThrow: arm === "capture-throw", trace: !!opts.trace });
  if (arm === "capture-late" || arm === "capture-late-clear") cap = await startCapture(context, page, { caps, mode: "after-load" });
  if (arm === "naive") {
    const s = await context.newCDPSession(page);
    extra.naive = { calls: 0, retrievedChars: 0, errors: 0 };
    await s.send("Network.enable");
    const q = [];
    s.on("Network.loadingFinished", (e) => q.push(e.requestId));
    extra.naiveDrain = async () => { for (const id of q) { extra.naive.calls++; try { const r = await s.send("Network.getResponseBody", { requestId: id }); extra.naive.retrievedChars += r.body.length; const kept = r.body.slice(0, 256 * 1024); void kept; } catch { extra.naive.errors++; } } };
  }
  if (arm === "stream") {
    const s = await context.newCDPSession(page);
    extra.stream = { started: 0, startErrors: [], eventsWithData: 0, eventBytesBase64: 0, bufferedChars: 0, retained: 0 };
    await s.send("Network.enable");
    s.on("Network.responseReceived", (e) => s.send("Network.streamResourceContent", { requestId: e.requestId }).then((r) => { extra.stream.started++; extra.stream.bufferedChars += (r.bufferedData ?? "").length; }, (err) => extra.stream.startErrors.push(String(err.message).slice(0, 80))));
    s.on("Network.dataReceived", (e) => { if (e.data) { extra.stream.eventsWithData++; extra.stream.eventBytesBase64 += e.data.length; if (extra.stream.retained < 256 * 1024) extra.stream.retained += Math.floor(e.data.length * 0.75); } });
  }
  if (arm === "pwbody") {
    extra.pwbody = { calls: 0, errors: 0 };
    page.on("response", (res) => { extra.pwbody.calls++; res.body().catch(() => { extra.pwbody.errors++; }); });
  }

  const t0 = Date.now();
  try {
    await page.goto(BASE + sc.path, { waitUntil: "domcontentloaded", timeout: sc.gotoTimeout ?? 15000 });
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(sc.settle);
  } catch (e) { out.notes.push(`navigation: ${String(e.message).split("\n")[0]}`); }
  out.scanMs = Date.now() - t0;
  if (arm === "refetch-control") extra.refetchText = await page.evaluate(() => fetch("/ident.js").then((r) => r.text())).catch((e) => `error:${e.message}`);
  if (arm === "capture-detach") await cap.session.detach().catch(() => {});
  if (arm === "capture-late-clear") { const s2 = await context.newCDPSession(page); await s2.send("Network.clearBrowserCache"); }
  if (extra.naiveDrain) await extra.naiveDrain();

  const t1 = Date.now();
  if (cap) capResult = await cap.finish();
  out.captureFinishMs = Date.now() - t1;

  out.finalUrl = page.url();
  const list = [...entries.values()].map((e) => [e.url, e.method, e.type, e.status, e.error]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  out.entries = list.length;
  out.entriesDigest = sha(JSON.stringify(list));
  out.entryList = list;
} finally {
  clearTimeout(killer);
  await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
}

out.counts = await fxGet("/__counts").catch(() => ({}));

// ---------- per-scenario assertions (candidate mechanism only)
if (capResult) {
  const body = (suffix) => capResult.bodies.find((b) => b.url.endsWith(suffix));
  const why = (suffix) => capResult.skipped.find((s) => s.url.endsWith(suffix))?.reason;
  const calledFor = (suffix) => capResult.callLog.some((c) => c.url.endsWith(suffix));
  out.capture = {
    bodies: capResult.bodies.map((b) => ({ url: b.url.replace(BASE, ""), bytes: b.bytes, sha256: sha(b.text) })),
    usedBytes: capResult.usedBytes,
    skipped: capResult.skipped.map((s) => ({ url: s.url.replace(BASE, ""), reason: s.reason, decodedBytes: s.decodedBytes })),
    getResponseBodyCalls: capResult.calls,
    callLog: capResult.callLog.map((c) => ({ ...c, url: c.url.replace(BASE, "") })),
    handlerErrors: capResult.errors.slice(0, 5),
    trace: capResult.trace,
  };
  const accounted = capResult.bodies.length + capResult.skipped.length;
  check("every tracked request ends as a body or a skip with a reason (none silently dropped)", accounted + capResult.untracked >= out.entries, { accounted, entries: out.entries });
  check("total decoded bytes kept <= per-scan cap", capResult.usedBytes <= (caps.perScan ?? 2 * MiB));
  check("no body kept above the per-body cap", capResult.bodies.every((b) => b.bytes <= (caps.perBody ?? 256 * 1024)));
  check("bodies kept <= max bodies", capResult.bodies.length <= (caps.maxBodies ?? 50));
  check("getResponseBody calls <= max bodies", capResult.calls <= (caps.maxBodies ?? 50));
  const A_JS = '/* ident A */ window.__ident="A";\n', A_CSS = '/* ident A */ body{--v:"A"}\n';
  if (arm === "capture-throw") check("every skip carries the capture-error reason (not a misleading 'empty')", capResult.skipped.every((s) => s.reason === "capture-error") && capResult.bodies.length === 0, capResult.skipped.map((s) => s.reason));
  else switch (scenario) {
    case "ident":
      check("captured JS text equals version A exactly", body("/ident.js")?.text === A_JS);
      check("captured CSS text equals version A exactly", body("/ident.css")?.text === A_CSS);
      check("captured sha256 equals sha256(A) for JS", body("/ident.js") && sha(body("/ident.js").text) === sha(A_JS));
      check("fixture served /ident.js exactly once (no extra request caused by capture)", out.counts["/ident.js"] === 1, out.counts["/ident.js"]);
      check("fixture served /ident.css exactly once", out.counts["/ident.css"] === 1, out.counts["/ident.css"]);
      break;
    case "oversize": check("300 KB body skipped as too-large and never retrieved", why("/over-300k.js") === "too-large" && !calledFor("/over-300k.js"), why("/over-300k.js")); check("small body still captured", !!body("/small.js")); break;
    case "huge": check("64 MiB body skipped as too-large and never retrieved", why("/huge-64m.js") === "too-large" && !calledFor("/huge-64m.js"), why("/huge-64m.js")); check("small body still captured", !!body("/small.js")); break;
    case "gzip":
      check("gzip small body captured with DECODED size 40960", body("/gz-small.js")?.bytes === 40960, body("/gz-small.js")?.bytes);
      check("brotli small body captured with DECODED size 40960", body("/br-small.js")?.bytes === 40960, body("/br-small.js")?.bytes);
      check("gzip bomb (small on the wire, 64 MiB decoded) skipped as too-large, never retrieved", why("/gz-bomb-64m.js") === "too-large" && !calledFor("/gz-bomb-64m.js"), why("/gz-bomb-64m.js"));
      break;
    case "cl":
      out.notes.push(`cl-short reason/bytes: ${JSON.stringify(capResult.skipped.find((s) => s.url.endsWith("cl-short.js")) ?? capResult.bodies.find((b) => b.url.endsWith("cl-short.js"))?.bytes)}`);
      out.notes.push(`cl-long: ${JSON.stringify(capResult.skipped.find((s) => s.url.endsWith("cl-long.js")) ?? "captured")}`);
      check("1 MiB chunked response with no Content-Length skipped as too-large, never retrieved", why("/chunked-1m.js") === "too-large" && !calledFor("/chunked-1m.js"), why("/chunked-1m.js"));
      check("small chunked response (no Content-Length) captured", !!body("/chunked-small.js"));
      check("a Content-Length that overstates the body does not yield a body", !body("cl-long.js"), why("cl-long.js"));
      check("a Content-Length that understates the body keeps only what the browser actually delivered (counted bytes)", !body("cl-short.js") || body("cl-short.js").bytes === 100, body("cl-short.js")?.bytes ?? why("cl-short.js"));
      break;
    case "many": check("20+ bodies kept, then the per-scan cap stops further retrieval", capResult.bodies.length >= 19 && capResult.skipped.some((s) => s.reason === "scan-cap" || s.reason === "count-cap"), { kept: capResult.bodies.length }); break;
    case "lines": check("200 KB single-line body captured", body("/oneline-200k.js")?.bytes === 204800); check("300 KB single-line body skipped", why("/oneline-300k.js") === "too-large"); break;
    case "evict": out.notes.push(`evict reasons: ${JSON.stringify(capResult.skipped.filter((s) => s.url.includes("/evict/")).map((s) => s.reason))}; kept ${capResult.bodies.filter((b) => b.url.includes("/evict/")).length}`); break;
    case "redirect": check("the 302 hop is reported as redirect (no body)", why("/redir-src.js") === "redirect", why("/redir-src.js")); check("the redirect target body is captured", !!body("/redir-dst.js")); break;
    case "empty": check("an empty 200 body is reported as empty", why("/empty.js") === "empty", why("/empty.js")); break;
    case "text":
      check("valid multi-byte UTF-8 captured byte-exact", !!body("/utf8-ok.js")); check("invalid UTF-8 not kept as 'original' (lossy decode)", !body("/invalid-utf8.js"), why("/invalid-utf8.js"));
      check("BOM file not kept as original (decode strips it)", !body("/bom.js"), why("/bom.js")); check("Latin-1 file not kept as original (non-UTF-8 charset declared)", !body("/latin1.js") && why("/latin1.js") === "non-utf8-charset-declared", why("/latin1.js")); break;
    case "endless": check("endless response never retrieved and reported as too-large-unfinished or unfinished", !calledFor("/endless.js") && /unfinished|too-large/.test(why("/endless.js") ?? ""), why("/endless.js")); check("capture finished within its deadline", out.captureFinishMs < 8000, out.captureFinishMs); break;
    case "busy": if (arm !== "capture") check("stalled renderer: bodies not kept, reasons are call-timeout/deadline/unfinished", capResult.skipped.filter((s) => s.url.endsWith(".js")).every((s) => /call-timeout|deadline|unfinished/.test(s.reason)), capResult.skipped.map((s) => s.reason)); check("a stalled renderer does not hang capture past its deadline", out.captureFinishMs < 9000, out.captureFinishMs); out.notes.push(`busy: small.js outcome ${why("/small.js") ?? "captured"}`); break;
    case "elig":
      for (const [s, r] of [["/nostore.js", "cache-private-or-no-store"], ["/private.js", "cache-private-or-no-store"], ["/setcookie.js", "set-cookie"], ["/pic.png", "not-script-or-stylesheet"], ["/data.json", "not-script-or-stylesheet"], ["/post.js", "not-get"], ["/auth.js", "not-script-or-stylesheet"], ["/poll.html", "not-script-or-stylesheet"]]) check(`${s} skipped as ${r} and never retrieved`, why(s) === r && !calledFor(s), why(s));
      check("html served as javascript is not kept (MIME is not proof)", !body("/html-as-js.js") && why("/html-as-js.js") === "html-like-content", why("/html-as-js.js"));
      check("plain eligible script and stylesheet captured", !!body("/small.js") && !!body("/elig.css")); break;
    case "cookie": check("a script request that carries the page's cookie is skipped as credentials", why("/small.js") === "credentials-request", why("/small.js") ?? "captured"); break;
  }
  if (arm === "capture-throw") check("handler errors were recorded, not thrown into the scanner", capResult.errors.length > 0, capResult.errors.length);
}
if (arm === "refetch-control") { check("CONTROL: a deliberate refetch makes the fixture counter go to 2", out.counts["/ident.js"] === 2, out.counts["/ident.js"]); check("CONTROL: the refetch returns version B, not A", /B/.test(extra.refetchText ?? ""), extra.refetchText); }
Object.assign(out, extra.naive ? { naive: extra.naive } : {}, extra.stream ? { stream: extra.stream } : {}, extra.pwbody ? { pwbody: extra.pwbody } : {});

// ---------- memory report
clearInterval(sampler); sample();
const cg = (f) => rd(`/sys/fs/cgroup/${f}`);
const stat = Object.fromEntries(cg("memory.stat").split("\n").map((l) => l.split(" ")).filter((x) => x[1]));
out.memory = {
  nodePeak: peaks.node, browserPeakRssSum: peaks.browserRss, browserPeakAnonSum: peaks.browserAnon, fixturePeakRss: peaks.fixtureRss,
  cgroupCurrentPeakSampled: peaks.cgroupCurrent, cgroupPeak: Number(cg("memory.peak")) || null, cgroupMax: cg("memory.max").trim(),
  stat: { anon: +stat.anon, file: +stat.file, shmem: +stat.shmem, sock: +stat.sock }, samples: peaks.samples, series: peaks.series.slice(0, 40),
};
fx.kill();
console.log("RESULT " + JSON.stringify(out));
process.exit(0);
