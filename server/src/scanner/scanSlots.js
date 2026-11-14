import { config } from "../config.js";

let running = 0;
const waiting = [];

// Run fn once a scan slot is free. At most maxConcurrentScans run at once;
// up to maxQueueLength wait; anything beyond that is rejected with a 503.
export async function withScanSlot(fn, limits = config) {
  if (running < limits.maxConcurrentScans) {
    running++;
  } else if (waiting.length < limits.maxQueueLength) {
    // The finishing scan hands its slot straight to us, so `running` stays put.
    await new Promise((resolve) => waiting.push(resolve));
  } else {
    const err = new Error("Too many scans in progress, try again shortly");
    err.status = 503;
    throw err;
  }

  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
