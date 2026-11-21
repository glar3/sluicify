import { expiresIn, formatBytes, reasonShort, reasonText } from "../../response/state.js";

// One quiet line under a scan that asked to keep responses: what was kept and, in words, what was not. The summary is
// counts and reasons only (the server never puts response text in the scan's own answer).
export function CaptureNotice({ summary, mode }) {
  if (!summary?.requested) return null;
  const skipped = Object.entries(summary.skipped ?? {}).filter(([, n]) => n > 0);
  let line;
  if (summary.state === "saved") {
    line = `Kept ${summary.saved} file${summary.saved === 1 ? "" : "s"} (${formatBytes(summary.bytes)}), deleted ${expiresIn(summary.expiresAt)}. Open a script or stylesheet and choose Response to read it.`;
  } else if (summary.state === "none") {
    line = "Nothing was kept from this scan.";
  } else {
    line = `Nothing was kept. ${reasonText(summary.reason, mode)}`;
  }
  return (
    <div role="status" data-testid="capture-notice" className="mx-auto mb-3 max-w-[1200px] rounded-md border border-border bg-surface px-4 py-3 text-xs text-muted">
      <p className="text-ink">{line}</p>
      {skipped.length > 0 && <p className="mt-1">Not kept: {skipped.map(([k, n]) => `${reasonShort(k, mode)} ${n}`).join(", ")}.</p>}
    </div>
  );
}
