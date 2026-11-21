import { useCallback, useEffect, useState } from "react";
import { Button } from "glisse";
import { Trash2 } from "lucide-react";
import { api } from "../../api.js";
import { expiresIn, formatBytes, reasonShort, responseFor } from "../../response/state.js";
import { ResponseViewer } from "./ResponseViewer.jsx";
import { nameOf } from "../../lib.js";

// The Response tab of the request inspector: read-only, owner-only, for scans made with the opt-in (on a test fixture, or
// on a real site where real mode is switched on). mode: the deployment's capture mode; it only changes the wording.
// It only ever reads what the server saved when the scan ran. It never fetches the page again, never rescans, and never
// puts captured text into the page as markup (the reader shows it as text).

// One report per scan, shared by every request of that scan that is inspected.
const reports = new Map();
const listeners = new Set();
const publish = (scanId, report) => {
  reports.set(scanId, report);
  listeners.forEach((l) => l(scanId));
};
// Drop what is cached for a scan (after a delete, or when a read finds the text gone); whoever is looking reloads it.
export const forgetResponses = (scanId) => {
  reports.delete(scanId);
  listeners.forEach((l) => l(scanId));
};

const fetchReport = (scanId, onError) =>
  api
    .responses(scanId)
    .then((r) => publish(scanId, r))
    .catch((err) => onError(err.offline ? "Can't reach Sluicify. Check your connection." : err.status === 404 ? "This scan is no longer saved." : err.message));

function useReport(scanId) {
  const [, tick] = useState(0);
  const [failed, setFailed] = useState(null);
  useEffect(() => {
    const l = (id) => {
      if (id !== scanId) return;
      tick((n) => n + 1);
      if (!reports.has(scanId)) fetchReport(scanId, setFailed);
    };
    listeners.add(l);
    if (!reports.has(scanId)) fetchReport(scanId, setFailed);
    return () => listeners.delete(l);
  }, [scanId]);
  const reload = useCallback(() => {
    setFailed(null);
    fetchReport(scanId, setFailed);
  }, [scanId]);
  return { report: reports.get(scanId) ?? null, failed, reload };
}

// The saved text of one response. State is keyed by what it is for, so a new selection reads as "loading" at once.
function useText(scanId, seq) {
  const key = seq == null ? null : `${scanId}:${seq}`;
  const [state, setState] = useState({ key: null });
  useEffect(() => {
    if (key === null) return undefined;
    const ctl = new AbortController();
    api
      .responseText(scanId, seq, ctl.signal)
      .then((text) => setState({ key, status: "ok", text }))
      .catch((err) => {
        if (err.name === "AbortError") return;
        // gone since the report was read (it expired, or was deleted elsewhere): say so and refresh what the report says
        if (err.status === 404) forgetResponses(scanId);
        setState({ key, status: "error", message: err.message });
      });
    return () => ctl.abort();
  }, [scanId, seq, key]);
  return state.key === key ? state : { status: "loading" };
}

const NOTE = "Saved as decoded text by the scanner's browser when this scan ran; not the bytes on the wire, and never fetched again.";

export function ResponseTab({ scanId, entry, mode }) {
  const { report, failed, reload } = useReport(scanId);
  const view = failed ? { kind: "error", text: failed } : responseFor(entry, report, mode);
  const item = view.kind === "captured" ? view.item : null;
  const body = useText(scanId, item ? item.seq : null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  async function remove() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteResponses(scanId);
      forgetResponses(scanId);
      setConfirming(false);
    } catch (err) {
      setDeleteError(err.message || "That didn't work.");
    } finally {
      setDeleting(false);
    }
  }

  const sentence =
    view.kind === "captured" ? (body.status === "ok" ? view.text : body.status === "error" ? body.message : "Opening the saved text…") : view.text;

  return (
    <div className="space-y-4 text-sm" data-state={view.kind}>
      <div role="status" aria-live="polite">
        <h3 className="font-display text-sm font-semibold text-ink">
          {{
            loading: "Response",
            captured: "Saved response",
            skipped: "Not saved",
            "not-observed": "Not saved",
            "not-eligible": "Not saved",
            "not-requested": "Not kept for this scan",
            disabled: "Not kept for this scan",
            unavailable: "Unavailable",
            expired: "Expired",
            deleted: "Deleted",
            error: "Could not load",
          }[view.kind]}
        </h3>
        {!(view.kind === "captured" && body.status === "ok") && <p className={`mt-1 text-xs ${["unavailable", "error"].includes(view.kind) ? "text-danger" : "text-muted"}`}>{sentence}</p>}
      </div>

      {view.kind === "error" && (
        <Button onClick={reload}>Try again</Button>
      )}

      {report?.state === "captured" && (
        <p className="text-xs text-muted">
          {report.saved} file{report.saved === 1 ? "" : "s"} saved ({formatBytes(report.bytes)}), deleted {expiresIn(report.expiresAt)}.
          {Object.keys(report.skipped ?? {}).length > 0 && ` Not saved: ${Object.entries(report.skipped).map(([k, n]) => `${reasonShort(k, mode)} ${n}`).join(", ")}.`}
        </p>
      )}

      {item && body.status === "ok" && <ResponseViewer key={`${scanId}:${item.seq}`} item={item} text={body.text} name={nameOf(entry.url)} />}
      {item && body.status === "loading" && <div role="status" className="h-24 rounded-md border border-border bg-raised" aria-label="Loading the saved text" />}

      <p className="text-xs leading-relaxed text-muted">{NOTE}</p>

      {report?.state === "captured" && (
        <div className="border-t border-border pt-4">
          {confirming ? (
            <div role="group" aria-label="Confirm deleting saved responses" className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-ink">Delete every saved response for this scan? The scan stays.</span>
              <Button variant="filled" onClick={remove} disabled={deleting} icon={<Trash2 size={13} aria-hidden />}>
                {deleting ? "Deleting" : "Delete saved responses"}
              </Button>
              <Button onClick={() => setConfirming(false)} disabled={deleting}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button onClick={() => setConfirming(true)} icon={<Trash2 size={13} aria-hidden />}>
              Delete saved responses
            </Button>
          )}
          {deleteError && (
            <p role="alert" className="mt-2 text-xs text-danger">
              {deleteError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

