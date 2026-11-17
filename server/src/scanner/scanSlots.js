import { config } from "../config.js";

let running = 0;
const waiting = [];

const abortError = () => Object.assign(new Error("The visitor left before the scan started"), { name: "AbortError" });

// Run fn once a scan slot is free. At most maxConcurrentScans run at once;
// up to maxQueueLength wait; anything beyond that is rejected with a 503.
// signal: if it aborts while we are still waiting, leave the queue (the visitor is gone).
export async function withScanSlot(fn, limits = config, signal) {
  if (signal?.aborted) throw abortError();
  if (running < limits.maxConcurrentScans) {
    running++;
  } else if (waiting.length < limits.maxQueueLength) {
    // The finishing scan hands its slot straight to us, so `running` stays put.
    await new Promise((resolve, reject) => {
      const entry = { resolve };
      waiting.push(entry);
      signal?.addEventListener(
        "abort",
        () => {
          const i = waiting.indexOf(entry);
          if (i === -1) return; // already got its slot
          waiting.splice(i, 1);
          reject(abortError());
        },
        { once: true },
      );
    });
  } else {
    const err = new Error("Too many scans in progress, try again shortly");
    err.status = 503;
    throw err;
  }

  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next.resolve();
    else running--;
  }
}
