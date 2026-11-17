import { useState, useCallback, useRef } from "react";
import { api } from "../api.js";

// A scan that hasn't answered by now is given up on (Cloudflare cuts requests off at 100 s).
const SCAN_TIMEOUT_MS = 90_000;

// The one action an error offers: "retry" (offline, a server error), "edit" (the
// address was refused), "limit" (the daily scan limit: sign in or look at the sample)
// or null (sign-in needed: nothing here fixes it).
export function errorAction(err) {
  if (err.status === 401) return null;
  if (err.status === 429) return "limit";
  return !err.status || err.status >= 500 ? "retry" : "edit";
}

export function useScan() {
  const [state, setState] = useState({
    status: "idle", // idle | loading | success | error
    data: null,
    error: null,
    action: null, // see errorAction
  });
  const running = useRef(null);

  // options.rescan: scan even if this account has a fresh saved copy.
  const run = useCallback(async (url, options) => {
    running.current?.abort("replaced");
    const ctl = new AbortController();
    running.current = ctl;
    const timer = setTimeout(() => ctl.abort("timeout"), SCAN_TIMEOUT_MS);
    setState({ status: "loading", data: null, error: null });
    try {
      const data = await api.scan(url, { ...options, signal: ctl.signal });
      if (running.current === ctl) setState({ status: "success", data, error: null });
    } catch (err) {
      if (running.current !== ctl) return; // a newer scan took over
      if (err.name === "AbortError") {
        // Cancelled by the visitor: back to the start. Timed out: say so.
        setState(
          ctl.signal.reason === "timeout"
            ? { status: "error", data: null, error: "That scan took too long. Try again.", action: "retry" }
            : { status: "idle", data: null, error: null },
        );
      } else {
        setState({ status: "error", data: null, error: err.message || "Something went wrong", action: errorAction(err) });
      }
    } finally {
      clearTimeout(timer);
    }
  }, []);

  const cancel = useCallback(() => running.current?.abort("cancelled"), []);

  // Show a saved result (a refresh, a recent scan) without rescanning.
  const restore = useCallback((data) => setState({ status: "success", data, error: null }), []);
  const fail = useCallback((error, action = null) => setState({ status: "error", data: null, error, action }), []);

  return { ...state, run, cancel, restore, fail };
}
