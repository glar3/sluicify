import http from "node:http";
import { closeSync, constants, fchmodSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { LIMITS, isId, newJobId, newTicketKeys, signTicket, validateCapture } from "./protocol.js";

// The app's side of the channel to the scanner (see protocol.js). The app asks; the scanner answers
// on the same connection; nothing else crosses. Every answer is untrusted until it has been counted,
// matched to the one job and scanner instance we are waiting for, and rebuilt by validateCapture.

const unavailable = (message = "Scanning is unavailable right now. Try again shortly.") => Object.assign(new Error(message), { status: 503 });
const abortError = () => Object.assign(new Error("cancelled"), { name: "AbortError" });

// Write the PUBLIC half of a new ticket key where the scanner can read it, and return the private
// half, which stays in this process's memory and is never written anywhere. A fresh pair at every app
// start. The app never reads the file back: a scanner that tampers with it can only change which
// tickets it accepts for itself, never get anything accepted by the app.
export function provisionTicketKeys(pubFile) {
  const { privateKey, pub } = newTicketKeys();
  mkdirSync(dirname(pubFile), { recursive: true });
  // The scanner can write into this directory, so nothing the app does here may follow a path the
  // scanner could have prepared: a random temporary name, created exclusively (it must not already
  // exist, as a file or a symlink), not following links, written and permissioned through the open
  // descriptor, then renamed over the key (rename replaces a symlink at the key, it never follows it).
  const tmp = `${pubFile}.${randomBytes(8).toString("hex")}.tmp`;
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
  try {
    writeSync(fd, pub);
    try {
      fchmodSync(fd, 0o644);
    } catch {
      // not supported on this platform (Windows)
    }
  } catch (err) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw err;
  }
  closeSync(fd);
  renameSync(tmp, pubFile);
  return privateKey;
}

// Which scanner instance is this? Read before each scan, never remembered across scans: a restart
// between two scans must show up as a new epoch, not as a refused ticket.
function readEpoch(socketPath, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const req = http.request({ socketPath, method: "GET", path: "/health", signal, timeout: 5000 }, (res) => {
      const chunks = [];
      let size = 0;
      res.on("data", (c) => {
        size += c.length;
        if (size > LIMITS.healthBytes) return req.destroy();
        chunks.push(c);
      });
      res.on("error", () => reject(unavailable()));
      res.on("end", () => {
        try {
          const { ok, epoch } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (res.statusCode === 200 && ok === true && isId(epoch)) return resolve(epoch);
        } catch {
          // fall through
        }
        reject(unavailable());
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => reject(signal?.aborted ? abortError() : unavailable()));
    req.end();
  });
}

// socketPath: the scanner's Unix socket. privateKey: from provisionTicketKeys.
// Returns a function (targetUrl, { signal }) -> capture.
export function createRemoteScanner({ socketPath, privateKey, scanTimeoutMs = 15000, now = Date.now }) {
  const waiting = new Set(); // job ids we have asked for and not yet had answered
  const lifetime = scanTimeoutMs + 45_000; // browser deadline, screenshots, and some slack

  // One ticket, one request, one answer.
  function post(targetUrl, epoch, signal, capture) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const job = newJobId();
      const exp = now() + lifetime;
      const ticket = signTicket(privateKey, { job, epoch, url: targetUrl.href, exp, capture });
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
              if (code === "stale_epoch") return finish(reject, Object.assign(new Error("scanner restarted"), { stale: true }));
              if (code === "busy") return finish(reject, Object.assign(new Error("Too many scans in progress, try again shortly"), { status: 503 }));
              if (code === "unavailable") return finish(reject, unavailable());
              if (code === "deadline") return finish(reject, Object.assign(new Error("Scan failed"), { status: 504 }));
              return finish(reject, Object.assign(new Error("Scan failed"), { status: 500 }));
            }
            try {
              if (!waiting.has(job)) throw new Error("answer for a job we are not waiting for");
              const answer = JSON.parse(body.toString("utf8"));
              if (!answer || answer.job !== job || answer.epoch !== epoch) throw new Error("wrong job or scanner instance");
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
          finish(reject, abortError());
        },
        { once: true },
      );
      req.end(ticket);
    });
  }

  return async function scan(targetUrl, { signal, capture = false } = {}) {
    // If the scanner restarts between reading its epoch and using it, the ticket is refused as stale.
    // Ask again once: the second try is a new job with a new ticket for the new instance.
    for (let attempt = 0; ; attempt++) {
      const epoch = await readEpoch(socketPath, signal);
      try {
        return await post(targetUrl, epoch, signal, capture === true);
      } catch (err) {
        if (!err.stale) throw err;
        if (attempt === 1) throw unavailable();
      }
    }
  };
}
