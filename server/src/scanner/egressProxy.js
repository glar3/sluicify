import http from "node:http";
import net from "node:net";
import { resolvePublicHost } from "../middleware/validateUrl.js";

// All browser traffic goes through this proxy. Every connection (including
// redirect hops, which Playwright's route() never sees) is resolved here,
// refused if the address is private, and then pinned to the checked IP.

const BLOCKED = "That address is not allowed";
const HOP_HEADERS = ["proxy-connection", "proxy-authorization", "connection", "keep-alive"];
const UPSTREAM_IDLE_MS = 30_000; // no bytes for this long: give up on the connection

export function createEgressProxy() {
  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url);
      const { address } = await resolvePublicHost(url.hostname);
      const headers = { ...req.headers };
      for (const h of HOP_HEADERS) delete headers[h];

      const upstream = http.request(
        {
          host: address,
          port: url.port || 80,
          method: req.method,
          path: url.pathname + url.search,
          headers,
        },
        (up) => {
          res.writeHead(up.statusCode, up.headers);
          up.pipe(res);
        },
      );
      upstream.on("error", () => res.destroy());
      // A slow or endless response must not hold a socket for the life of the process.
      upstream.setTimeout(UPSTREAM_IDLE_MS, () => upstream.destroy());
      res.on("close", () => upstream.destroy());
      req.pipe(upstream);
    } catch (err) {
      // The header lets the scanner tell "we blocked it" from a real 403.
      if (err.message === BLOCKED) res.writeHead(403, { "x-sluicify-blocked": "1" }).end();
      else res.writeHead(502).end();
    }
  });

  // HTTPS / WSS tunnels
  server.on("connect", async (req, client, head) => {
    client.on("error", () => {});
    // Attached before any await: a browser that gives up during the DNS lookup must not
    // leave a socket behind once the lookup finishes.
    let upstream = null;
    let gone = false;
    client.on("close", () => {
      gone = true;
      upstream?.destroy();
    });
    try {
      const { hostname, port } = new URL(`http://${req.url}`);
      const { address } = await resolvePublicHost(hostname);
      if (gone) return;
      upstream = net.connect(Number(port) || 443, address, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on("error", () => client.destroy());
      upstream.setTimeout(UPSTREAM_IDLE_MS, () => upstream.destroy());
    } catch (err) {
      client.end(err.message === BLOCKED ? "HTTP/1.1 403 Forbidden\r\n\r\n" : "HTTP/1.1 502 Bad Gateway\r\n\r\n");
    }
  });

  return server;
}

let started;

// Lazily start one shared proxy on a random loopback port; resolves to its port.
export function egressProxyPort() {
  started ??= new Promise((resolve, reject) => {
    const server = createEgressProxy();
    server.once("error", reject);
    server.unref(); // the Express app keeps the process alive, not the proxy
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  }).catch((err) => {
    started = undefined;
    throw err;
  });
  return started;
}
