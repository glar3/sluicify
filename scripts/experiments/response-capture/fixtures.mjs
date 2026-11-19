// V0 EXPERIMENT ONLY (synthetic content, fake secrets). A fixture web server run as its OWN child process
// so its memory never mixes with the harness's Node numbers. Bytes are generated as streams, never held whole.
//
//   node fixtures.mjs <port>        prints "READY <port>" when listening
//   GET /__counts                   JSON { path: requestCount }  (the server-side request counter)
//   GET /__reset                    zero the counters
//   GET /__stats                    { rss, heapUsed }  of THIS process
//
// Every response is deliberately simple so a count of requests per path means something. Paths are listed in
// ROUTES below; the harness (run.mjs) builds pages that load them.
import http from "node:http";
import net from "node:net";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { addExtraRoutes } from "./fixtures-extra.mjs";

const port = Number(process.argv[2] || 8080);
const counts = Object.create(null);
const bump = (p) => (counts[p] = (counts[p] || 0) + 1);

// Version A the first time /ident.* is requested, version B on every later request.
const identBody = (kind, n) => (kind === "js" ? `/* ident ${n === 1 ? "A" : "B"} */ window.__ident=${JSON.stringify(n === 1 ? "A" : "B")};\n` : `/* ident ${n === 1 ? "A" : "B"} */ body{--v:"${n === 1 ? "A" : "B"}"}\n`);

// A script of exactly `bytes` bytes: valid JS, one comment line then `;` padding in `lineLen` chunks.
function* jsChunks(bytes, { lineLen = 1000, chunk = 64 * 1024, tag = "" } = {}) {
  const head = `/* synthetic ${tag} */\n`;
  let left = bytes;
  if (left <= head.length) { yield Buffer.alloc(left, 0x3b); return; }
  yield Buffer.from(head); left -= head.length;
  const line = Buffer.concat([Buffer.alloc(lineLen - 1, 0x3b), Buffer.from("\n")]);
  const oneChunk = Buffer.concat(Array(Math.max(1, Math.floor(chunk / lineLen))).fill(line));
  while (left > 0) {
    if (left >= oneChunk.length) { yield oneChunk; left -= oneChunk.length; } else { yield Buffer.alloc(left, 0x3b); left = 0; }
  }
}
const streamOf = (gen) => Readable.from(gen, { objectMode: false });
const send = (res, status, headers, body) => { res.writeHead(status, headers); if (body === undefined) return res.end(); if (typeof body === "string" || Buffer.isBuffer(body)) return res.end(body); body.pipe(res); };
const JS = { "content-type": "application/javascript" };
const CSS = { "content-type": "text/css" };
const LONG_LINE_BYTES = 200 * 1024;

const pageFor = (scripts, extra = "") => `<!doctype html><meta charset=utf-8><title>fixture</title>${scripts.map((s) => `<script src="${s}"></script>`).join("")}${extra}<p>fixture</p>`;

const routes = {
  // ---- pages
  "/": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/small.js"])),
  "/page/ident": (req, res) => send(res, 200, { "content-type": "text/html" }, `<!doctype html><meta charset=utf-8><link rel=stylesheet href="/ident.css"><script src="/ident.js"></script><p>ident</p>`),
  "/page/oversize": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/over-300k.js", "/small.js"])),
  "/page/huge": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/huge-64m.js", "/small.js"])),
  "/page/gzip": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/gz-small.js", "/br-small.js", "/gz-bomb-64m.js", "/small.js"])),
  "/page/cl": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor([`http://127.0.0.1:${port + 1}/cl-short.js`, `http://127.0.0.1:${port + 1}/cl-long.js`, "/chunked-1m.js", "/chunked-small.js", "/small.js"])),
  "/page/many": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(Array.from({ length: 200 }, (_, i) => `/many/${i}.js`))),
  "/page/lines": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/oneline-200k.js", "/oneline-300k.js", "/small.js"])),
  "/page/evict": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(Array.from({ length: 6 }, (_, i) => `/evict/${i}.js`))),
  "/page/redirect": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/redir-src.js", "/small.js"])),
  "/page/empty": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/empty.js", "/small.js"])),
  "/page/text": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/utf8-ok.js", "/invalid-utf8.js", "/bom.js", "/latin1.js", "/small.js"])),
  "/page/endless": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/endless.js", "/small.js"])),
  "/page/busy": (req, res) => send(res, 200, { "content-type": "text/html" }, pageFor(["/small.js", "/busy.js"])),
  "/page/elig": (req, res) => send(res, 200, { "content-type": "text/html" }, `<!doctype html><meta charset=utf-8><link rel=stylesheet href="/elig.css"><script src="/small.js"></script><script src="/nostore.js"></script><script src="/private.js"></script><script src="/setcookie.js"></script><script src="/html-as-js.js"></script><img src="/pic.png"><script>
fetch("/data.json"); fetch("/post.js", { method: "POST", body: "x" }); fetch("/auth.js", { headers: { authorization: "Bearer FAKE-TOKEN-000" } }); fetch("/poll.html");
</script><p>elig</p>`),
  "/page/cookie": (req, res) => send(res, 200, { "content-type": "text/html", "set-cookie": "sid=FAKE-SESSION-000; Path=/" }, pageFor(["/small.js"])),
  "/page/refetch": (req, res) => send(res, 200, { "content-type": "text/html" }, `<!doctype html><meta charset=utf-8><script src="/ident.js"></script><p>refetch</p>`),

  // ---- resources
  "/small.js": (req, res) => send(res, 200, JS, `/* small */ window.__small=1;\n`),
  "/ident.js": (req, res) => send(res, 200, JS, identBody("js", bump("/ident.js:serve"))),
  "/ident.css": (req, res) => send(res, 200, CSS, identBody("css", bump("/ident.css:serve"))),
  "/over-300k.js": (req, res) => send(res, 200, JS, streamOf(jsChunks(300 * 1024, { tag: "over-300k" }))),
  "/huge-64m.js": (req, res) => send(res, 200, { ...JS, "content-length": String(64 * 1024 * 1024) }, streamOf(jsChunks(64 * 1024 * 1024, { tag: "huge" }))),
  "/gz-small.js": (req, res) => send(res, 200, { ...JS, "content-encoding": "gzip" }, zlib.gzipSync(Buffer.concat([...jsChunks(40 * 1024, { tag: "gz-small" })]))),
  "/br-small.js": (req, res) => send(res, 200, { ...JS, "content-encoding": "br" }, zlib.brotliCompressSync(Buffer.concat([...jsChunks(40 * 1024, { tag: "br-small" })]))),
  "/gz-bomb-64m.js": (req, res) => { res.writeHead(200, { ...JS, "content-encoding": "gzip" }); const z = zlib.createGzip(); z.pipe(res); streamOf(jsChunks(64 * 1024 * 1024, { tag: "bomb" })).pipe(z); },
  "/chunked-small.js": (req, res) => { res.writeHead(200, JS); res.write("/* chunked small */\n"); res.end("window.__c=1;\n"); },
  "/chunked-1m.js": (req, res) => { res.writeHead(200, JS); streamOf(jsChunks(1024 * 1024, { tag: "chunked-1m" })).pipe(res); },
  "/oneline-200k.js": (req, res) => send(res, 200, JS, Buffer.concat([Buffer.from("/*"), Buffer.alloc(LONG_LINE_BYTES - 4, 0x78), Buffer.from("*/")])),
  "/oneline-300k.js": (req, res) => send(res, 200, JS, Buffer.concat([Buffer.from("/*"), Buffer.alloc(300 * 1024 - 4, 0x78), Buffer.from("*/")])),
  "/redir-src.js": (req, res) => send(res, 302, { location: "/redir-dst.js" }),
  "/redir-dst.js": (req, res) => send(res, 200, JS, `/* redirect target */ window.__r=1;\n`),
  "/empty.js": (req, res) => send(res, 200, JS, ""),
  "/utf8-ok.js": (req, res) => send(res, 200, { "content-type": "application/javascript; charset=utf-8" }, `/* é中\u{1f600} valid utf-8 */ window.__u=1;\n`),
  "/invalid-utf8.js": (req, res) => send(res, 200, { "content-type": "application/javascript; charset=utf-8" }, Buffer.concat([Buffer.from("/* "), Buffer.from([0xff, 0xfe, 0xf0, 0x9f, 0x98]), Buffer.from(" */ window.__i=1;\n")])),
  "/bom.js": (req, res) => send(res, 200, JS, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("/* bom */ window.__b=1;\n")])),
  "/latin1.js": (req, res) => send(res, 200, { "content-type": "application/javascript; charset=iso-8859-1" }, Buffer.from("/* caf\xe9 */ window.__l=1;\n", "latin1")),
  "/endless.js": (req, res) => { // roughly 1 MB per 100 ms until the client goes away or 20 s pass
    res.writeHead(200, JS); const t0 = Date.now(); const buf = Buffer.alloc(1024 * 1024, 0x3b);
    const iv = setInterval(() => { if (Date.now() - t0 > 20000 || res.destroyed) { clearInterval(iv); res.end(); return; } res.write(buf); }, 100);
    res.on("close", () => clearInterval(iv));
  },
  "/busy.js": (req, res) => send(res, 200, JS, "setTimeout(function(){ var t=Date.now(); while(Date.now()-t<60000){} }, 300);\n"),
  "/elig.css": (req, res) => send(res, 200, CSS, "body{color:#123}\n"),
  "/nostore.js": (req, res) => send(res, 200, { ...JS, "cache-control": "no-store" }, "/* no-store */\n"),
  "/private.js": (req, res) => send(res, 200, { ...JS, "cache-control": "private, max-age=60" }, "/* private */\n"),
  "/setcookie.js": (req, res) => send(res, 200, { ...JS, "set-cookie": "t=FAKE-000; Path=/" }, "/* set-cookie */\n"),
  "/html-as-js.js": (req, res) => send(res, 200, JS, "<!doctype html><html><body>this is html served as javascript</body></html>\n"),
  "/pic.png": (req, res) => send(res, 200, { "content-type": "image/png" }, Buffer.from("89504e470d0a1a0a", "hex")),
  "/data.json": (req, res) => send(res, 200, { "content-type": "application/json" }, '{"fake":"FAKE-SECRET-000"}'),
  "/post.js": (req, res) => send(res, 200, JS, "/* post */\n"),
  "/auth.js": (req, res) => send(res, 200, JS, "/* auth */\n"),
  "/poll.html": (req, res) => send(res, 200, { "content-type": "text/html" }, "<p>poll</p>"),
};
for (let i = 0; i < 200; i++) routes[`/many/${i}.js`] = (req, res) => send(res, 200, JS, streamOf(jsChunks(100 * 1024, { tag: `many-${i}` })));
for (let i = 0; i < 6; i++) routes[`/evict/${i}.js`] = (req, res) => send(res, 200, JS, streamOf(jsChunks(100 * 1024, { tag: `evict-${i}` })));

addExtraRoutes(routes, { send, streamOf, jsChunks, JS, pageFor, port });

const server = http.createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (path === "/__counts") return send(res, 200, { "content-type": "application/json" }, JSON.stringify(counts));
  if (path === "/__reset") { for (const k of Object.keys(counts)) delete counts[k]; return send(res, 200, {}, "ok"); }
  if (path === "/__stats") { const m = process.memoryUsage(); return send(res, 200, { "content-type": "application/json" }, JSON.stringify({ rss: m.rss, heapUsed: m.heapUsed })); }
  if (path === "/favicon.ico") return send(res, 404, {});
  const hit = routes[path];
  if (!hit) return send(res, 404, {}, "no");
  bump(path);
  hit(req, res);
});
server.keepAliveTimeout = 0;
server.listen(port, "127.0.0.1", () => console.log(`READY ${port}`));

// A second, raw-socket server (so headers can lie): Content-Length shorter than the body, longer than the body.
const raw = net.createServer((sock) => {
  sock.once("data", (d) => {
    const path = /^GET (\S+)/.exec(String(d))?.[1] ?? "/";
    bump(path);
    const body = (n, tag) => `/* ${tag} */\n` + ";".repeat(Math.max(0, n - 20)) + "\n";
    if (path === "/cl-short.js") { const b = body(400 * 1024, "cl-short"); sock.end(`HTTP/1.1 200 OK\r\ncontent-type: application/javascript\r\ncontent-length: 100\r\nconnection: close\r\n\r\n${b}`); }
    else if (path === "/cl-long.js") sock.end(`HTTP/1.1 200 OK\r\ncontent-type: application/javascript\r\ncontent-length: 1099511627776\r\nconnection: close\r\n\r\n/* cl-long: claims 1 TiB, sends 40 bytes */\n`);
    else sock.end("HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
  });
  sock.on("error", () => {});
});
raw.listen(port + 1, "127.0.0.1");
