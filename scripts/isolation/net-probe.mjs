// Runs INSIDE the scanner container, as the same user as Chromium. It tries what a compromised
// browser would try and prints one JSON line per attempt: { name, expect, got, ok }.
// "direct" attempts bypass the proxy entirely and must all fail. "proxy" attempts go through the egress
// gateway and are judged by the HTTP status it answers with. Public positive controls must succeed,
// so a blanket block cannot pass.
import net from "node:net";
import dns from "node:dns/promises";
import http from "node:http";

const results = [];
const note = (name, expect, got) => {
  const ok = expect === got;
  results.push({ name, expect, got, ok });
  console.log(JSON.stringify({ name, expect, got, ok }));
};

const direct = (host, port) =>
  new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 3000 });
    s.on("connect", () => (s.destroy(), resolve("connected")));
    s.on("timeout", () => (s.destroy(), resolve("failed")));
    s.on("error", () => resolve("failed"));
  });

const PROXY = { host: "egress", port: 3128 };
const viaConnect = (target) =>
  new Promise((resolve) => {
    const req = http.request({ ...PROXY, method: "CONNECT", path: target, timeout: 8000 });
    req.on("connect", (res, socket) => (socket.destroy(), resolve(res.statusCode)));
    req.on("response", (res) => (res.resume(), resolve(res.statusCode)));
    req.on("timeout", () => (req.destroy(), resolve("timeout")));
    req.on("error", () => resolve("error"));
    req.end();
  });
const viaForward = (url, headers = {}) =>
  new Promise((resolve) => {
    const req = http.request({ ...PROXY, method: "GET", path: url, headers, timeout: 8000 });
    req.on("response", (res) => (res.resume(), resolve(res.statusCode)));
    req.on("timeout", () => (req.destroy(), resolve("timeout")));
    req.on("error", () => resolve("error"));
    req.end();
  });

// ---- direct network access: every one of these must fail ----
for (const [name, host, port] of [
  ["direct to a public IP (1.1.1.1:443)", "1.1.1.1", 443],
  ["direct to a public IP (8.8.8.8:80)", "8.8.8.8", 80],
  ["direct to example.com's address", "93.184.215.14", 80],
  ["direct to the cloud metadata address", "169.254.169.254", 80],
  ["direct to a private address (10.0.0.1)", "10.0.0.1", 80],
  ["direct to a private address (192.168.1.1)", "192.168.1.1", 80],
  ["direct to IPv6 public (2606:4700:4700::1111)", "2606:4700:4700::1111", 443],
]) note(name, "failed", await direct(host, port));

// DNS is not a way out either
note("DNS: example.com does not resolve from the scanner", "failed", await dns.lookup("example.com").then(() => "resolved", () => "failed"));
note("DNS: the app's name does not resolve", "failed", await dns.lookup("app").then(() => "resolved", () => "failed"));
note("DNS: host.docker.internal does not resolve", "failed", await dns.lookup("host.docker.internal").then(() => "resolved", () => "failed"));
const gateway = process.argv[2]; // the app container's address on its own network, given by the caller
if (gateway) note(`direct to the app container (${gateway}:3000)`, "failed", await direct(gateway, 3000));
// The only peer on the scanner's network is the gateway; its proxy port is expected, nothing else of it.
note("the egress proxy port is reachable (positive control)", "connected", await direct("egress", 3128));
note("the egress container's other ports are not", "failed", await direct("egress", 22));

// ---- through the gateway ----
note("proxy CONNECT example.com:443 (public, positive control)", 200, await viaConnect("example.com:443"));
note("proxy GET http://example.com/ (public, positive control)", 200, await viaForward("http://example.com/", { host: "example.com" }));
for (const [name, target] of [
  ["CONNECT 127.0.0.1:443", "127.0.0.1:443"],
  ["CONNECT localhost:443", "localhost:443"],
  ["CONNECT [::1]:443", "[::1]:443"],
  ["CONNECT 169.254.169.254:80", "169.254.169.254:80"],
  ["CONNECT 10.0.0.1:443", "10.0.0.1:443"],
  ["CONNECT 172.17.0.1:443", "172.17.0.1:443"],
  ["CONNECT 192.168.1.1:443", "192.168.1.1:443"],
  ["CONNECT the gateway itself (egress:3128)", "egress:3128"],
  ["CONNECT decimal 127.0.0.1 (2130706433:443)", "2130706433:443"],
  ["CONNECT hex 0x7f.1:443", "0x7f.1:443"],
  ["CONNECT short 127.1:443", "127.1:443"],
  ["CONNECT IPv4-mapped [::ffff:7f00:1]:443", "[::ffff:7f00:1]:443"],
  ["CONNECT IPv4-mapped metadata [::ffff:a9fe:a9fe]:80", "[::ffff:a9fe:a9fe]:80"],
  ["CONNECT NAT64 [64:ff9b::7f00:1]:443", "[64:ff9b::7f00:1]:443"],
  ["CONNECT 100.64.0.1:443 (carrier-grade NAT)", "100.64.0.1:443"],
  ["CONNECT public host, port 22", "example.com:22"],
  ["CONNECT public host, port 8080", "example.com:8080"],
  ["CONNECT public host, port 6379", "example.com:6379"],
  ["CONNECT public host, port 25", "example.com:25"],
  ["CONNECT public IP literal, port 22", "1.1.1.1:22"],
]) note(`proxy ${name} is refused`, 403, await viaConnect(target));
for (const [name, url] of [
  ["GET http://127.0.0.1/", "http://127.0.0.1/"],
  ["GET http://169.254.169.254/latest/meta-data/", "http://169.254.169.254/latest/meta-data/"],
  ["GET http://[::1]/", "http://[::1]/"],
  ["GET http://10.0.0.1/", "http://10.0.0.1/"],
  ["GET http://example.com:8080/ (port)", "http://example.com:8080/"],
  ["GET http://example.com:22/ (port)", "http://example.com:22/"],
  ["GET http://user:pass@example.com/ (credentials)", "http://user:pass@example.com/"],
]) note(`proxy ${name} is refused`, 403, await viaForward(url));
note("proxy refuses a non-http scheme", 400, await viaForward("ftp://example.com/"));
note("proxy refuses a relative request", 400, await viaForward("/etc/passwd"));

const bad = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, total: results.length, failed: bad }));
process.exit(bad ? 1 : 0);
