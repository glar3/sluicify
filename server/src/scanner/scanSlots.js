import { config } from "../config.js";

let running = 0;
const waiting = [];

const abortError = () => Object.assign(new Error("The visitor left before the scan started"), { name: "AbortError" });
const busy = (message, retryAfter) => Object.assign(new Error(message), { status: 503, retryAfter });

// Run fn once a scan slot is free. At most maxConcurrentScans run at once, and up to maxQueueLength
// more wait (the running scans do not count against the queue). Anything beyond that is refused at
// once with a 503, and a place in the queue is only held for maxQueueWaitMs: the route is synchronous,
// so a visitor is looking at a spinner while they wait, and the wait plus the scan itself has to stay
// inside what a proxy in front will tolerate. A waiter that gives up (time, or the visitor leaving)
// takes nothing with it: it is removed from the queue and never holds or consumes a slot.
// signal: if it aborts while we are still waiting, leave the queue (the visitor is gone).
export async function withScanSlot(fn, limits = config, signal) {
  if (signal?.aborted) throw abortError();
  if (running < limits.maxConcurrentScans) {
    running++;
  } else if (waiting.length < limits.maxQueueLength) {
    // The finishing scan hands its slot straight to us, so `running` stays put.
    await new Promise((resolve, reject) => {
      const entry = {};
      const leave = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const i = waiting.indexOf(entry);
        if (i === -1) return false; // already handed a slot
        waiting.splice(i, 1);
        return true;
      };
      const onAbort = () => leave() && reject(abortError());
      const timer = setTimeout(
        () => leave() && reject(busy("The scan queue is full of slow scans. Try again in a minute.", 30)),
        limits.maxQueueWaitMs ?? 30_000,
      );
      entry.resolve = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      waiting.push(entry);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  } else {
    throw busy("Too many scans in progress, try again shortly", 10);
  }

  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next.resolve();
    else running--;
  }
}

// For tests and the health log: what the queue looks like right now.
export const slotState = () => ({ running, waiting: waiting.length });
