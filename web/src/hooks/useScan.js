import { useState, useCallback } from "react";
import { scan } from "../api.js";

export function useScan() {
  const [state, setState] = useState({
    status: "idle", // idle | loading | success | error
    data: null,
    error: null,
  });

  const run = useCallback(async (url) => {
    setState({ status: "loading", data: null, error: null });
    try {
      const data = await scan(url);
      setState({ status: "success", data, error: null });
    } catch (err) {
      setState({
        status: "error",
        data: null,
        error: err.message || "Something went wrong",
      });
    }
  }, []);

  // Show a previous result (e.g. after a page refresh) without rescanning.
  const restore = useCallback((data) => {
    setState({ status: "success", data, error: null });
  }, []);

  return { ...state, run, restore };
}
