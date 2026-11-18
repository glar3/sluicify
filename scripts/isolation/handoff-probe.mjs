// Runs INSIDE the app container (the only place besides the scanner that has the socket and key).
// Attacks the scanner's control channel the way a bad caller would, and checks the one good path
// still works. One JSON line per check: { name, expect, got, ok }.
import http from "node:http";
import { readFileSync } from "node:fs";
import { newJobId, signTicket, resultMac } from "/app/server/src/scanner/protocol.js";

const SOCKET = "/run/scanner/scan.sock";
const key = Buffer.from(readFileSync("/run/scanner/key", "utf8").trim(), "base64url");
const results = [];
const note = (name, expect, got) => {
  const ok = expect === got;
  results.push({ name, expect, got, ok });
  console.log(JSON.stringify({ name, expect, got, ok }));
};

const call = (method, path, body = "", extra = {}) =>
  new Promise((resolve) => {
    const req = http.request({ socketPath: SOCKET, method, path, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), ...extra }, timeout: 60000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8"), headers: res.headers }));
    });
    req.on("error", (e) => resolve({ status: e.code ?? "error", body: "" }));
    req.on("timeout", () => (req.destroy(), resolve({ status: "timeout", body: "" })));
    req.end(body);
  });

const ticket = (over = {}) => {
  const t = { job: newJobId(), url: "https://example.com/", exp: Date.now() + 60_000, ...over };
  return { ...t, text: signTicket(key, t) };
};
const code = async (r) => (r.status === 200 ? 200 : `${r.status}:${JSON.parse(r.body || "{}").error ?? ""}`);

note("GET /health works only when the scanner proved its isolation", 200, (await call("GET", "/health")).status);
note("unknown path is refused", 404, (await call("GET", "/etc/passwd")).status);
note("GET /scan is refused", 404, (await call("GET", "/scan")).status);
note("POST /proxy is refused (no general-purpose endpoint)", 404, (await call("POST", "/proxy", "{}")).status);
note("unsigned body is refused", "401:bad_ticket", await code(await call("POST", "/scan", JSON.stringify({ v: 1, job: newJobId(), url: "https://example.com/", exp: Date.now() + 60000, mac: "AAAA" }))));
note("garbage body is refused", "401:bad_ticket", await code(await call("POST", "/scan", "not json")));
{
  const t = ticket();
  const tampered = JSON.stringify({ ...JSON.parse(t.text), url: "https://example.org/" });
  note("a ticket with its URL changed is refused", "401:bad_ticket", await code(await call("POST", "/scan", tampered)));
}
{
  const t = ticket({ exp: Date.now() - 1000 });
  note("an expired ticket is refused", "401:expired", await code(await call("POST", "/scan", t.text)));
}
{
  const t = ticket({ exp: Date.now() + 3_600_000 });
  note("a ticket dated an hour ahead is refused", "401:expired", await code(await call("POST", "/scan", t.text)));
}
{
  const other = Buffer.alloc(32, 7);
  const t = { job: newJobId(), url: "https://example.com/", exp: Date.now() + 60000 };
  note("a ticket signed with another key is refused", "401:bad_ticket", await code(await call("POST", "/scan", signTicket(other, t))));
}
note("an oversized request body is refused", "413:too_large", await code(await call("POST", "/scan", "x".repeat(6000))));
for (const [name, url] of [
  ["a validly signed ticket for a non-web port is refused by the scanner itself", "https://example.com:8443/"],
  ["a validly signed ticket for a credentialed URL is refused", "https://user:pw@example.com/"],
  ["a validly signed ticket for file: is refused", "file:///etc/passwd"],
]) note(name, "401:bad_ticket", await code(await call("POST", "/scan", ticket({ url }).text)));

// The one good path, then replay of the same ticket.
const good = ticket();
const first = await call("POST", "/scan", good.text);
note("a good ticket scans a public page (positive control)", 200, first.status);
if (first.status === 200) {
  const parsed = JSON.parse(first.body);
  note("the answer names the job it was asked for", good.job, parsed.job);
  note("the answer is signed for that job", first.headers["x-scan-mac"], resultMac(key, good.job, first.body));
  note("the answer carries no cookie values", false, /"value"/.test(JSON.stringify(parsed.capture.cookies)));
  note("the answer holds entries and a screenshot", true, parsed.capture.entries.length > 0 && parsed.capture.screenshot?.startsWith("data:image/jpeg;base64,"));
}
note("replaying the same ticket is refused", "409:replay", await code(await call("POST", "/scan", good.text)));

const bad = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, total: results.length, failed: bad }));
process.exit(bad ? 1 : 0);
