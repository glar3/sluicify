import http from "node:http";
import net from "node:net";
import { ALLOWED_PORTS, portOf, resolvePublicHost } from "../middleware/validateUrl.js";

// The egress gateway. All browser traffic goes through this proxy. Every connection (including
// redirect hops, which Playwright's route() never sees) is resolved here, refused if the address
// is not public or the port is not 80/443, and then pinned to the checked IP.
//
// In the Compose deployment this runs in its own container: the scanner (Chromium) is on a Docker
// network with no route out, and this is the only thing it can reach, so Chromium cannot go around
// it. The proxy itself holds no secrets and mounts no volumes.

const BLOCKED = "That address is not allowed";
const HOP_HEADERS = ["proxy-connection", "proxy-authorization", "connection", "keep-alive"];
const UPSTREAM_IDLE_MS = 30_000; // no bytes for this long: give up on the connection
const MAX_CONNECTIONS = 256;
const MAX_BYTES_PER_CONNECTION = 256 * 1024 * 1024; // one endless response must not run for ever

const blocked = () => new Error(BLOCKED);

// Forward the bytes, but never more than `limit` in either direction of one connection.
function capped(from, to, limit, onExceed) {
  let seen = 0;
  from.on("data", (chunk) => {
    seen += chunk.length;
    if (seen > limit) onExceed();
  });
  from.pipe(to);
}

// resolve: how a name becomes a checked public address, and ports: which ports may be connected to.
// Production always uses the real check and 80/443; the arguments exist so tests can aim names at local
// fixtures and count connections (they cannot widen what the deployed gateway does: it passes neither).
export function createEgressProxy({ resolve = resolvePublicHost, ports = ALLOWED_PORTS, maxConnections = MAX_CONNECTIONS, maxBytes = MAX_BYTES_PER_CONNECTION } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      let url;
      try {
        url = new URL(req.url);
      } catch {
        throw Object.assign(new Error("bad request"), { status: 400 });
      }
      // Plain-http forwarding only: https goes through CONNECT. No other scheme, no credentials.
      if (url.protocol !== "http:") throw Object.assign(new Error("bad request"), { status: 400 });
      if (url.username || url.password || !ports.has(portOf(url))) throw blocked();
      const { address } = await resolve(url.hostname);
      const headers = { ...req.headers };
      for (const h of HOP_HEADERS) delete headers[h];

      const upstream = http.request(
        {
          host: address,
          port: portOf(url),
          method: req.method,
          path: url.pathname + url.search,
          headers,
        },
        (up) => {
          // Only this proxy may say "we blocked it": a site cannot forge that marker.
          const out = { ...up.headers };
          delete out["x-sluicify-blocked"];
          res.writeHead(up.statusCode, out);
          capped(up, res, maxBytes, () => {
            up.destroy();
            res.destroy();
          });
        },
      );
      upstream.on("error", () => res.destroy());
      // A slow or endless response must not hold a socket for the life of the process.
      upstream.setTimeout(UPSTREAM_IDLE_MS, () => upstream.destroy());
      res.on("close", () => upstream.destroy());
      capped(req, upstream, maxBytes, () => {
        upstream.destroy();
        res.destroy();
      });
    } catch (err) {
      // The header lets the scanner tell "we blocked it" from a real 403.
      if (err.message === BLOCKED) res.writeHead(403, { "x-sluicify-blocked": "1" }).end();
      else if (err.status === 400) res.writeHead(400).end();
      else res.writeHead(502).end();
    }
  });
  server.maxConnections = maxConnections;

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
      let target;
      try {
        target = new URL(`http://${req.url}`);
      } catch {
        throw Object.assign(new Error("bad request"), { status: 400 });
      }
      const port = target.port === "" ? 443 : Number(target.port);
      if (target.username || target.password || !ports.has(port)) throw blocked();
      const { address } = await resolve(target.hostname);
      if (gone) return;
      upstream = net.connect(port, address, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(head);
        capped(upstream, client, maxBytes, () => {
          upstream.destroy();
          client.destroy();
        });
        capped(client, upstream, maxBytes, () => {
          upstream.destroy();
          client.destroy();
        });
      });
      upstream.on("error", () => client.destroy());
      upstream.setTimeout(UPSTREAM_IDLE_MS, () => upstream.destroy());
    } catch (err) {
      client.end(err.message === BLOCKED ? "HTTP/1.1 403 Forbidden\r\n\r\n" : err.status === 400 ? "HTTP/1.1 400 Bad Request\r\n\r\n" : "HTTP/1.1 502 Bad Gateway\r\n\r\n");
    }
  });

  return server;
}

let started;

// Lazily start one shared proxy on a random loopback port; resolves to its port. Used by tests and
// local scripts only: the deployed scanner talks to the separate gateway container instead.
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
