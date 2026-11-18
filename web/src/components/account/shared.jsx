import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "glisse";
import { MiniFace } from "../Window.jsx";

// Pieces the My scans and Share links pages have in common.

export const button =
  "inline-flex h-11 fine:h-8 items-center justify-center gap-1.5 rounded-md border border-strong bg-surface px-3 text-xs font-medium text-ink transition-colors duration-150 hover:bg-raised disabled:pointer-events-none disabled:opacity-45";

export function Spinner() {
  return (
    <div className="py-10 grid place-items-center text-muted">
      <Loader2 className="motion-safe:animate-spin" aria-label="Loading" />
    </div>
  );
}

// Load something, with loading and error states. `load` must be stable (useCallback).
export function useLoad(load) {
  const [state, setState] = useState({ status: "loading" });
  const reload = useCallback(
    () =>
      load()
        .then((data) => setState({ status: "ready", data }))
        .catch((err) => setState({ status: "error", error: err.message })),
    [load],
  );
  useEffect(() => {
    reload();
  }, [reload]);
  return [state, reload];
}

// One small Curious, one sentence, one action.
export function Notice({ children, action }) {
  return (
    <div className="win mx-auto flex max-w-md flex-col items-center gap-4 p-6 text-center">
      <MiniFace className="size-6 text-accent" />
      <p className="text-[15px] text-ink">{children}</p>
      {action}
    </div>
  );
}

export function LoadError({ error, reload }) {
  return (
    <Notice
      action={
        <Button type="button" onClick={reload}>
          Try again
        </Button>
      }
    >
      <span role="alert">{error}</span>
    </Notice>
  );
}

// A change just made, said to screen readers and (briefly) shown. tone "error" is an alert.
export function Status({ status }) {
  const [gone, setGone] = useState(null);
  useEffect(() => {
    if (!status || status.tone === "error") return undefined;
    const t = setTimeout(() => setGone(status), 6000);
    return () => clearTimeout(t);
  }, [status]);
  if (!status || gone === status) return <p role="status" className="sr-only" />;
  return (
    <p role={status.tone === "error" ? "alert" : "status"} className={`text-sm ${status.tone === "error" ? "text-danger" : "text-muted"}`}>
      {status.text}
    </p>
  );
}

// Give focus back to a row's "more actions" button after a dialog from its menu closes.
export const focusMenu = (rowId) => document.querySelector(`[data-row="${CSS.escape(rowId)}"] [aria-haspopup]`)?.focus();

// After a dialog closes: back to the row's "more actions" button, or to the element with this id.
export const giveBack = (rowId) => (document.getElementById(rowId) ?? document.querySelector(`[data-row="${CSS.escape(rowId ?? "")}"] [aria-haspopup]`))?.focus();
