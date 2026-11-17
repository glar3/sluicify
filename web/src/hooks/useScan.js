import { useState, useCallback } from "react";
import { api } from "../api.js";

// The one action an error offers: "retry" (offline, a server error), "edit" (the
// address was refused) or null (a limit, or sign-in: nothing here fixes it).
export function errorAction(err) {
  if (err.status === 401 || err.status === 429) return null;
  return !err.status || err.status >= 500 ? "retry" : "edit";
}

export function useScan() {
  const [state, setState] = useState({
    status: "idle", // idle | loading | success | error
    data: null,
    error: null,
    action: null, // see errorAction
  });

  // options.rescan: scan even if this account has a fresh saved copy.
  const run = useCallback(async (url, options) => {
    setState({ status: "loading", data: null, error: null });
    try {
      const data = await api.scan(url, options);
      setState({ status: "success", data, error: null });
    } catch (err) {
      setState({ status: "error", data: null, error: err.message || "Something went wrong", action: errorAction(err) });
    }
  }, []);

  // Show a saved result (a refresh, a recent scan) without rescanning.
  const restore = useCallback((data) => setState({ status: "success", data, error: null }), []);
  const fail = useCallback((error, action = null) => setState({ status: "error", data: null, error, action }), []);

  return { ...state, run, restore, fail };
}
