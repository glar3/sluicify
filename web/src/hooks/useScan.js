import { useState, useCallback } from "react";
import { api } from "../api.js";

export function useScan() {
  const [state, setState] = useState({
    status: "idle", // idle | loading | success | error
    data: null,
    error: null,
  });

  // options.rescan: scan even if this account has a fresh saved copy.
  const run = useCallback(async (url, options) => {
    setState({ status: "loading", data: null, error: null });
    try {
      const data = await api.scan(url, options);
      setState({ status: "success", data, error: null });
    } catch (err) {
      setState({ status: "error", data: null, error: err.message || "Something went wrong" });
    }
  }, []);

  // Show a saved result (a refresh, a recent scan) without rescanning.
  const restore = useCallback((data) => setState({ status: "success", data, error: null }), []);
  const fail = useCallback((error) => setState({ status: "error", data: null, error }), []);

  return { ...state, run, restore, fail };
}
