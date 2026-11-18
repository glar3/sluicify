import http from "node:http";
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { LIMITS, newJobId, signTicket, validateCapture, verifyResultMac } from "./protocol.js";

// The app's side of the channel to the scanner (see protocol.js). The app asks; the scanner answers
// on the same connection; nothing else crosses. Every answer is untrusted until it has been counted,
// authenticated, matched to the one job we are waiting for, and rebuilt by validateCapture.

const unavailable = (message = "Scanning is unavailable right now. Try again shortly.") => Object.assign(new Error(message), { status: 503 });

// A fresh signing key at every app start, written where the scanner can read it. The app keeps its own
// copy in memory and never reads the file back, so a scanner that tampers with the file can only make
// its own checks fail, never get anything accepted.
export function provisionKey(keyFile) {
  const key = randomBytes(32);
  mkdirSync(dirname(keyFile), { recursive: true });
  const tmp = `${keyFile}.${process.pid}.tmp`;
  writeFileSync(tmp, key.toString("base64url"), { mode: 0o640 });
  chmodSync(tmp, 0o640);
  renameSync(tmp, keyFile);
  return key;
}

// socketPath: the scanner's Unix socket. Returns a function (targetUrl, { signal }) -> capture.
export function createRemoteScanner({ socketPath, key, scanTimeoutMs = 15000, now = Date.now }) {
  const waiting = new Set(); // job ids we have asked for and not yet had answered
  const lifetime = scanTimeoutMs + 45_000; // browser deadline, screenshots, and some slack

  return function scan(targetUrl, { signal } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(Object.assign(new Error("cancelled"), { name: "AbortError" }));
      const job = newJobId();
      const exp = now() + lifetime;
      const ticket = signTicket(key, { job, url: targetUrl.href, exp });
      waiting.add(job);

      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        waiting.delete(job);
        fn(value);
      };

      const req = http.request(
        { socketPath, method: "POST", path: "/scan", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(ticket) } },
        (res) => {
          const ok = res.statusCode === 200;
          const cap = ok ? LIMITS.resultBytes : LIMITS.errorBytes;
          // Refuse a declared size over the cap before reading a byte of it.
          const declared = Number(res.headers["content-length"]);
          if (Number.isFinite(declared) && declared > cap) {
            req.destroy();
            return finish(reject, Object.assign(new Error("scan result too large"), { status: 502 }));
          }
          const chunks = [];
          let size = 0;
          res.on("data", (chunk) => {
            size += chunk.length;
            if (size > cap) {
              // Counted as it arrives: stop reading the moment it is over, before anything is parsed.
              req.destroy();
              return finish(reject, Object.assign(new Error("scan result too large"), { status: 502 }));
            }
            chunks.push(chunk);
          });
          res.on("error", () => finish(reject, unavailable()));
          res.on("end", () => {
            const body = Buffer.concat(chunks);
            if (!ok) {
              let code = "failed";
              try {
                code = JSON.parse(body.toString("utf8")).error;
              } catch {
                // keep "failed"
              }
              if (code === "busy") return finish(reject, Object.assign(new Error("Too many scans in progress, try again shortly"), { status: 503 }));
              if (code === "unavailable") return finish(reject, unavailable());
              return finish(reject, Object.assign(new Error("Scan failed"), { status: 500 }));
            }
            try {
              // Authenticated first, as bytes; only then parsed.
              if (!waiting.has(job)) throw new Error("answer for a job we are not waiting for");
              if (!verifyResultMac(key, job, body, res.headers["x-scan-mac"])) throw new Error("bad signature");
              const answer = JSON.parse(body.toString("utf8"));
              if (!answer || answer.job !== job) throw new Error("wrong job");
              finish(resolve, validateCapture(answer.capture));
            } catch {
              // Not what we asked for. Say nothing about why on the wire or in the answer.
              finish(reject, Object.assign(new Error("Scan failed"), { status: 502 }));
            }
          });
        },
      );
      req.on("error", () => finish(reject, unavailable()));
      const timer = setTimeout(() => {
        req.destroy();
        finish(reject, Object.assign(new Error("Scan failed"), { status: 504 }));
      }, lifetime);
      signal?.addEventListener(
        "abort",
        () => {
          req.destroy(); // the scanner sees the connection close and shuts the browser
          finish(reject, Object.assign(new Error("cancelled"), { name: "AbortError" }));
        },
        { once: true },
      );
      req.end(ticket);
    });
  };
}
