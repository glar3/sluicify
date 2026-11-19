// V0 EXPERIMENT ONLY. Extra fixtures added for the review round (targeted gaps). Registered by fixtures.mjs.
// Synthetic content only.
export function addExtraRoutes(routes, { send, streamOf, jsChunks, JS, pageFor, port }) {
  const html = { "content-type": "text/html" };
  const trickle = (res, bytes, parts, ms) => {
    res.writeHead(200, JS);
    let i = 0;
    const part = Math.floor(bytes / parts);
    const iv = setInterval(() => {
      if (res.destroyed) return clearInterval(iv);
      i++;
      res.write(Buffer.alloc(i === parts ? bytes - part * (parts - 1) : part, 0x3b));
      if (i === parts) { clearInterval(iv); res.end(); }
    }, ms);
    res.on("close", () => clearInterval(iv));
  };
  const comment = (n, fill = 0x78) => Buffer.concat([Buffer.from("/*"), Buffer.alloc(n - 4, fill), Buffer.from("*/")]);

  // in-flight visibility of dataReceived (finite, slow responses)
  routes["/page/trickle"] = (req, res) => send(res, 200, html, pageFor(["/trickle-small.js", "/trickle.js"]));
  routes["/trickle.js"] = (req, res) => trickle(res, 600 * 1024, 6, 400);
  routes["/trickle-small.js"] = (req, res) => trickle(res, 100 * 1024, 5, 300);

  // a script requested twice in one document: the second request can be served from the browser's memory cache
  routes["/page/cache"] = (req, res) => send(res, 200, html, pageFor(["/cached.js", "/cached-big.js"], `<script>setTimeout(function(){ ["/cached.js","/cached-big.js"].forEach(function(u){ var s=document.createElement("script"); s.src=u; document.head.appendChild(s); }); }, 600);</script>`));
  routes["/cached.js"] = (req, res) => send(res, 200, { ...JS, "cache-control": "max-age=3600" }, streamOf(jsChunks(100 * 1024, { tag: "cached" })));
  routes["/cached-big.js"] = (req, res) => send(res, 200, { ...JS, "cache-control": "max-age=3600" }, streamOf(jsChunks(300 * 1024, { tag: "cached-big" })));

  // redirects whose own responses carry bodies
  routes["/page/redirbody"] = (req, res) => send(res, 200, html, pageFor(["/rb-src.js", "/small.js"]));
  routes["/rb-src.js"] = (req, res) => send(res, 302, { location: "/rb-mid.js", "content-type": "text/plain" }, Buffer.alloc(300 * 1024, 0x78));
  routes["/rb-mid.js"] = (req, res) => send(res, 302, { location: "/rb-dst.js", "content-type": "text/plain" }, Buffer.alloc(1024, 0x79));
  routes["/rb-dst.js"] = (req, res) => send(res, 200, JS, "/* redirect-body target */ window.__rb=1;\n");

  // data: and blob: script URLs
  routes["/page/schemes"] = (req, res) => send(res, 200, html, `<!doctype html><meta charset=utf-8><script src="data:application/javascript;base64,${Buffer.from("/* data small */ window.__d=1;").toString("base64")}"></script><script src="data:application/javascript;base64,${Buffer.alloc(300 * 1024, 0x3b).toString("base64")}"></script><script>var b=new Blob(["/* blob */ window.__bl=1;"],{type:"application/javascript"}); var s=document.createElement("script"); s.src=URL.createObjectURL(b); document.head.appendChild(s);</script><script src="/small.js"></script><p>schemes</p>`);

  // a cross-site iframe (localhost vs 127.0.0.1) and a dedicated worker: requests the page's own CDP session may not see
  routes["/page/frames"] = (req, res) => send(res, 200, html, `<!doctype html><meta charset=utf-8><script src="/small.js"></script><iframe src="http://localhost:${port}/page/ident"></iframe><script>new Worker("/worker.js");</script><p>frames</p>`);
  routes["/worker.js"] = (req, res) => send(res, 200, JS, "importScripts('/small.js'); fetch('/poll.html');\n");

  // sizes at the cap and worst-case JSON escaping (control characters, quotes and backslashes, 4-byte characters)
  routes["/page/caps"] = (req, res) => send(res, 200, html, pageFor(["/exact-cap.js", "/cap-plus1.js", "/ctrl-256k.js", "/emoji-256k.js", "/quote-256k.js", "/ff-256k.js"]));
  routes["/exact-cap.js"] = (req, res) => send(res, 200, JS, comment(262144));
  routes["/cap-plus1.js"] = (req, res) => send(res, 200, JS, comment(262145));
  routes["/ctrl-256k.js"] = (req, res) => send(res, 200, JS, Buffer.alloc(262144, 0x01));
  routes["/emoji-256k.js"] = (req, res) => send(res, 200, { "content-type": "application/javascript; charset=utf-8" }, Buffer.from("\u{1F600}".repeat(65536)));
  // counted at exactly the cap, but every byte is invalid UTF-8: the browser returns one U+FFFD (3 bytes in UTF-8) per byte
  routes["/ff-256k.js"] = (req, res) => send(res, 200, JS, Buffer.alloc(262144, 0xff));
  routes["/quote-256k.js"] = (req, res) => send(res, 200, JS, Buffer.concat([Buffer.from("/*"), Buffer.from('"\\'.repeat(131068)), Buffer.from("*/")]));

  // endless responses with different chunking, to learn when in-flight counting is visible
  const endless = (res, first, chunk, ms) => {
    res.writeHead(200, JS);
    const t0 = Date.now();
    if (first) res.write(Buffer.alloc(first, 0x3b));
    const iv = setInterval(() => { if (Date.now() - t0 > 20000 || res.destroyed) { clearInterval(iv); res.end(); return; } res.write(Buffer.alloc(chunk, 0x3b)); }, ms);
    res.on("close", () => clearInterval(iv));
  };
  routes["/page/endless2"] = (req, res) => send(res, 200, html, pageFor(["/endless2.js", "/small.js"]));
  routes["/endless2.js"] = (req, res) => endless(res, 0, 8 * 1024, 20);
  routes["/page/endless3"] = (req, res) => send(res, 200, html, pageFor(["/endless3.js", "/small.js"]));
  routes["/endless3.js"] = (req, res) => endless(res, 300 * 1024, 8 * 1024, 50);
}
