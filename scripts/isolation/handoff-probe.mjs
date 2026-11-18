// Runs INSIDE the app container (the only place besides the scanner that has the socket).
// Attacks the scanner's control channel the way a bad caller would, and checks the one good path still works.
// One JSON line per check: { name, expect, got, ok }.
//
// The app's real ticket key is a private key that exists only in the running app's memory, so this probe
// cannot use it, and that is the point. To play "the app" it swaps in a public key of its OWN (the same
// thing a compromised scanner could do to the file), and puts the original back in the "after" phase.
//
//   node - prepare   before a scanner restart: attacks, the good path, replay, concurrent duplicates.
//                    Prints one {"state": ...} line holding tickets made for the current scanner instance.
//   node - after     after `docker restart <scanner>`, with STATE set to that line's value: the old tickets
//                    must all be refused as stale, a new one must work, and the original key is restored.
import http from "node:http";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { newJobId, newTicketKeys, signTicket } from "/app/server/src/scanner/protocol.js";

const SOCKET = "/run/scanner/scan.sock";
const PUB = "/run/scanner/ticket.pub";
const mode = process.argv[2];
const results = [];
const note = (name, expect, got) => {
  const ok = expect === got;
  results.push({ name, expect, got, ok });
  console.log(JSON.stringify({ name, expect, got, ok }));
};

const call = (method, path, body = "", extra = {}) =>
  new Promise((resolve) => {
    const req = http.request({ socketPath: SOCKET, method, path, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), ...extra }, timeout: 90000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8"), headers: res.headers }));
    });
    req.on("error", (e) => resolve({ status: e.code ?? "error", body: "" }));
    req.on("timeout", () => (req.destroy(), resolve({ status: "timeout", body: "" })));
    req.end(body);
  });
const code = (r) => (r.status === 200 ? 200 : `${r.status}:${JSON.parse(r.body || "{}").error ?? ""}`);
const health = async () => JSON.parse((await call("GET", "/health")).body || "{}");

if (mode === "prepare") {
  // What the shared volume holds: the public key and the socket, and nothing that could mint a ticket.
  const files = readdirSync("/run/scanner").sort().join(",");
  note("the control volume holds only the socket and the PUBLIC ticket key", "scan.sock,ticket.pub", files);
  const original = readFileSync(PUB, "utf8");
  note("the app's key file is a public key, not a private one", false, /PRIVATE/.test(original) || original.length > 200);

  // Play the app with a key of our own.
  const mine = newTicketKeys();
  writeFileSync(PUB, mine.pub);
  const { epoch } = await health();
  note("the scanner announces an epoch", true, typeof epoch === "string" && epoch.length === 22);
  const ticket = (over = {}, key = mine.privateKey) => {
    const t = { job: newJobId(), epoch, url: "https://example.com/", exp: Date.now() + 60_000, ...over };
    return { ...t, text: signTicket(key, t) };
  };

  note("GET /health works only when the scanner proved its isolation", 200, (await call("GET", "/health")).status);
  note("unknown path is refused", 404, (await call("GET", "/etc/passwd")).status);
  note("GET /scan is refused", 404, (await call("GET", "/scan")).status);
  note("POST /proxy is refused (no general-purpose endpoint)", 404, (await call("POST", "/proxy", "{}")).status);
  note("unsigned body is refused", "401:bad_ticket", code(await call("POST", "/scan", JSON.stringify({ v: 2, job: newJobId(), epoch, url: "https://example.com/", exp: Date.now() + 60000, sig: "AAAA" }))));
  note("garbage body is refused", "401:bad_ticket", code(await call("POST", "/scan", "not json")));
  {
    const t = ticket();
    const tampered = JSON.stringify({ ...JSON.parse(t.text), url: "https://example.org/" });
    note("a ticket with its URL changed is refused", "401:bad_ticket", code(await call("POST", "/scan", tampered)));
    const relabelled = JSON.stringify({ ...JSON.parse(t.text), epoch: newJobId() });
    note("a ticket with its epoch relabelled is refused", "401:bad_ticket", code(await call("POST", "/scan", relabelled)));
  }
  note("a ticket signed by someone else is refused", "401:bad_ticket", code(await call("POST", "/scan", ticket({}, newTicketKeys().privateKey).text)));
  note("an expired ticket is refused", "401:expired", code(await call("POST", "/scan", ticket({ exp: Date.now() - 1000 }).text)));
  note("a ticket dated an hour ahead is refused", "401:expired", code(await call("POST", "/scan", ticket({ exp: Date.now() + 3_600_000 }).text)));
  note("a properly signed ticket for another scanner instance is refused as stale", "401:stale_epoch", code(await call("POST", "/scan", ticket({ epoch: newJobId() }).text)));
  note("an oversized request body is refused", "413:too_large", code(await call("POST", "/scan", "x".repeat(6000))));
  for (const [name, url] of [
    ["a validly signed ticket for a non-web port is refused by the scanner itself", "https://example.com:8443/"],
    ["a validly signed ticket for a credentialed URL is refused", "https://user:pw@example.com/"],
    ["a validly signed ticket for file: is refused", "file:///etc/passwd"],
  ]) note(name, "401:bad_ticket", code(await call("POST", "/scan", ticket({ url }).text)));

  // Five identical tickets at once: exactly one scan may run.
  const dup = ticket();
  const racers = await Promise.all(Array.from({ length: 5 }, () => call("POST", "/scan", dup.text)));
  const codes = racers.map(code).map(String).sort().join(" ");
  note("five identical tickets sent at once: one scan, four replays", "200 409:replay 409:replay 409:replay 409:replay", codes);
  const first = racers.find((r) => r.status === 200);
  if (first) {
    const parsed = JSON.parse(first.body);
    note("the answer names the job it was asked for", dup.job, parsed.job);
    note("the answer names the scanner instance it came from", epoch, parsed.epoch);
    note("the answer carries no cookie values", false, /"value"/.test(JSON.stringify(parsed.capture.cookies)));
    note("the answer holds entries and a screenshot", true, parsed.capture.entries.length > 0 && parsed.capture.screenshot?.startsWith("data:image/jpeg;base64,"));
  }
  note("replaying the consumed ticket afterwards is still refused", "409:replay", code(await call("POST", "/scan", dup.text)));

  // For after the restart: one ticket that was consumed, one that never was.
  const unconsumed = ticket();
  console.log(JSON.stringify({ state: { epoch, original, mine: mine.privateKey.export({ type: "pkcs8", format: "pem" }), consumed: dup.text, unconsumed: unconsumed.text } }));
} else if (mode === "after") {
  const state = JSON.parse(process.env.STATE).state;
  const { createPrivateKey } = await import("node:crypto");
  const mine = createPrivateKey(state.mine);
  const { epoch } = await health();
  note("a restarted scanner has a different epoch", true, typeof epoch === "string" && epoch !== state.epoch);
  note("a ticket that was used before the restart is refused as stale (not replayable into the fresh memory)", "401:stale_epoch", code(await call("POST", "/scan", state.consumed)));
  note("a ticket that was never used before the restart is refused as stale too", "401:stale_epoch", code(await call("POST", "/scan", state.unconsumed)));
  const fresh = { job: newJobId(), epoch, url: "https://example.com/", exp: Date.now() + 60_000 };
  note("a ticket for the new instance works (positive control)", 200, code(await call("POST", "/scan", signTicket(mine, fresh))));
  // Put the app's own key back, and show the probe's key no longer works.
  writeFileSync(PUB, state.original);
  note("with the app's key restored, the probe's key is refused", "401:bad_ticket", code(await call("POST", "/scan", signTicket(mine, { job: newJobId(), epoch, url: "https://example.com/", exp: Date.now() + 60_000 }))));
}

const bad = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, total: results.length, failed: bad }));
process.exit(bad ? 1 : 0);
