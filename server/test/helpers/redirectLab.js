import http from "node:http";
import net from "node:net";
import { mock } from "node:test";
import { createEgressProxy } from "../../src/scanner/egressProxy.js";
import { resolvePublicHost } from "../../src/middleware/validateUrl.js";

// A deterministic lab for redirect and address checks: no internet, no public host, nothing random.
//
//   fixtures   local servers that COUNT every connection made to them (IPv4 loopback, IPv6 loopback)
//   DNS        a table of names, including names that answer differently each time (rebinding)
//   proxy      the REAL gateway code with the REAL address policy (resolvePublicHost), fed that DNS table
//
// The one place the lab departs from production: when the real policy APPROVES a public address, the
// connection goes to a local fixture instead (there is no public host to connect to). A refused name never
// gets an address at all, so "refused" here means exactly what it means in the gateway. A spy on the
// gateway's outgoing calls records every connection it tried, so "never contacted" is measured, not assumed.
//
// This is fixture-level evidence. It says nothing about Docker networking or the sandboxed Chromium in the
// scanner container: scripts/verify-isolation.sh checks those, separately.

export const PUBLIC_IP = "93.184.215.14";

export async function startLab() {
  // --- fixtures ---
  const counted = (handler) => {
    const server = http.createServer((req, res) => {
      server.hits++;
      handler(req, res);
    });
    server.hits = 0;
    server.connections = 0;
    server.on("connection", () => server.connections++);
    return server;
  };
  const listen = (server, host) =>
    new Promise((resolve) => {
      server.once("error", () => resolve(null)); // e.g. no IPv6 loopback on this machine
      server.listen(0, host, () => resolve(server.address().port));
    });

  const site = counted((req, res) => {
    const u = new URL(req.url, "http://lab.test");
    if (u.pathname === "/redir") return res.writeHead(u.searchParams.get("status") === "301" ? 301 : 302, { location: u.searchParams.get("to") }).end();
    if (u.pathname === "/embed") {
      // a page that reaches for a private address three ways: an image, a fetch, and a frame
      const to = JSON.stringify(u.searchParams.get("to"));
      return res.writeHead(200, { "content-type": "text/html" }).end(`<title>embed</title><img src=${to}><iframe src=${to}></iframe><script>fetch(${to}, { mode: "no-cors" }).catch(() => {})</script>`);
    }
    res.writeHead(200, { "content-type": "text/html" }).end("<title>public page</title>public page");
  });
  const privateV4 = counted((req, res) => res.end("PRIVATE-V4-SECRET"));
  const privateV6 = counted((req, res) => res.end("PRIVATE-V6-SECRET"));
  const ports = { site: await listen(site, "127.0.0.1"), v4: await listen(privateV4, "127.0.0.1"), v6: await listen(privateV6, "::1") };
  const fixtures = { site, privateV4, privateV6 };

  // --- DNS table: name -> answer(s), or a function for a name that changes its mind ---
  const lookups = [];
  const rebinding = { n: 0 };
  const table = {
    "public.test": [PUBLIC_IP],
    "private.test": ["10.0.0.5"],
    "mixed.test": [PUBLIC_IP, "10.0.0.5"],
    "meta.test": ["169.254.169.254"],
    localhost: ["127.0.0.1", "::1"], // what real DNS says
    "loop.test": ["127.0.0.1"],
    "v6loop.test": ["::1"],
    "v6private.test": ["fd00::1"],
    "mapped.test": ["::ffff:a9fe:a9fe"],
    "nat64.test": ["64:ff9b::7f00:1"],
    "rebind.test": () => (rebinding.n++ === 0 ? [PUBLIC_IP] : ["127.0.0.1"]),
  };
  const lookup = async (name) => {
    lookups.push(name);
    const answer = table[name];
    if (!answer) throw new Error("getaddrinfo ENOTFOUND");
    return (typeof answer === "function" ? answer() : answer).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };

  // --- the gateway, with a decision log ---
  const decisions = [];
  const resolve = async (host) => {
    try {
      const checked = await resolvePublicHost(host, lookup);
      decisions.push({ host, verdict: "approved", address: checked.address });
      return { address: "127.0.0.1", family: 4 }; // the lab's only departure from production
    } catch (err) {
      decisions.push({ host, verdict: "refused", why: err.message });
      throw err;
    }
  };
  // 80 and 443 are open (as in production), and so are the private fixtures' own ports, so a refusal can only come
  // from the address policy and never from the port rule hiding it.
  const allowedPorts = new Set([80, 443, ports.site, ports.v4, ports.v6].filter(Boolean));
  const proxy = createEgressProxy({ resolve, ports: allowedPorts });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  const proxyPort = proxy.address().port;

  // --- spy on everything the gateway tries to connect to ---
  const attempts = [];
  const note = (target) => {
    const host = target?.host ?? target?.hostname;
    const port = Number(target?.port);
    if (host && port && port !== proxyPort) attempts.push(`${String(host).replace(/^\[|\]$/g, "")}:${port}`);
  };
  const realRequest = http.request;
  const realConnect = net.connect;
  const request = mock.method(http, "request", function (...args) {
    note(args[0]);
    return realRequest.apply(this, args);
  });
  const connect = mock.method(net, "connect", function (...args) {
    if (typeof args[0] === "object") note(args[0]);
    else note({ port: args[0], host: args[1] });
    return realConnect.apply(this, args);
  });

  return {
    ports,
    fixtures,
    proxyPort,
    decisions,
    lookups,
    attempts,
    hasV6: ports.v6 !== null,
    // every connection any fixture saw, in total
    contacted: () => ({ v4: privateV4.connections, v6: privateV6.connections, hits: privateV4.hits + privateV6.hits }),
    close: async () => {
      request.mock.restore();
      connect.mock.restore();
      await Promise.all([proxy, site, privateV4, privateV6].map((s) => new Promise((r) => (s.listening ? (s.close(r), s.closeAllConnections?.()) : r()))));
    },
  };
}

// What a browser does with a redirect: ask the proxy, and if the answer is a 3xx, ask again for the
// Location, up to `max` hops. https goes through CONNECT, as in the browser. Returns the chain.
export async function follow(proxyPort, startUrl, max = 6) {
  const chain = [];
  let current = new URL(startUrl);
  for (let hop = 0; hop < max; hop++) {
    if (!["http:", "https:"].includes(current.protocol)) {
      chain.push({ url: current.href, stopped: "not a web address" });
      break;
    }
    if (current.protocol === "https:") {
      const status = await new Promise((resolve) => {
        const req = http.request({ host: "127.0.0.1", port: proxyPort, method: "CONNECT", path: `${current.hostname}:${current.port || 443}` });
        req.on("connect", (res, socket) => (socket.destroy(), resolve(res.statusCode)));
        req.on("response", (res) => (res.resume(), resolve(res.statusCode)));
        req.on("error", () => resolve("error"));
        req.end();
      });
      chain.push({ url: current.href, status });
      break;
    }
    const res = await new Promise((resolve) => {
      const req = http.request({ host: "127.0.0.1", port: proxyPort, method: "GET", path: current.href });
      req.on("response", (r) => {
        let body = "";
        r.on("data", (c) => (body += c));
        r.on("end", () => resolve({ status: r.statusCode, location: r.headers.location, blocked: r.headers["x-sluicify-blocked"] === "1", body }));
        r.on("error", () => resolve({ status: r.statusCode, location: r.headers.location }));
      });
      req.on("error", () => resolve({ status: "error" }));
      req.end();
    });
    chain.push({ url: current.href, status: res.status, blocked: res.blocked ?? false, body: res.body });
    if (res.status >= 300 && res.status < 400 && res.location) current = new URL(res.location, current);
    else break;
  }
  return chain;
}
