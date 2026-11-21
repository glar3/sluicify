import { useId } from "react";

// The explicit opt-in for keeping a scan's scripts and stylesheets. It appears only for a signed-in visitor, only while the
// server announces capture, and only for an address its mode allows (an announced test fixture, or in real mode an
// ordinary public address), so a normal visitor never sees it. It starts unchecked every time and is never remembered.
// Ticking it asks; the server decides, and refuses anything its mode does not allow however this is set.
//
// mode: "synthetic" (the test facility) or "real". Real mode carries the reviewed draft wording, including that a saved
// file can hold secrets and that this is only for pages the visitor is allowed to copy.
//
// compact: once a result is showing, the long explanation folds away (it is still one click away, and always in the page
// for screen readers through aria-describedby).
export function CaptureOptIn({ checked, onChange, limits, mode = "synthetic", compact = false }) {
  const id = useId();
  const help = `${id}-help`;
  const hours = limits?.ttlHours ?? 24;
  const files = limits?.bodies ?? 50;
  const total = limits?.scanMiB ?? 2;
  const real = mode === "real";
  const text = real ? (
    <>
      Sluicify saves the decoded text of up to {files} scripts and stylesheets this scan loads ({total} MiB in total) so you can read them in each request&apos;s Response tab. Only you can
      see them. They are deleted after {hours} hours, or sooner if you delete them or the scan, and they are never in shared links. Files sent with cookies or marked private are skipped. A
      saved file can still contain keys, tokens or personal details, even though Sluicify hides likely secrets when it shows one. Only turn this on for pages you are allowed to copy.
    </>
  ) : (
    <>
      Test fixtures only. Saves the decoded text of up to {files} JavaScript and CSS files ({total} MiB in total) so you can read them in each request&apos;s Response tab.
      Only you can see them. They are deleted after {hours} hours, or sooner if you delete them or the scan. Files sent with cookies or marked private are skipped. Masking is best effort: a
      saved file can still hold secrets.
    </>
  );
  return (
    <div className="mt-3 rounded-lg border border-border bg-surface px-3 py-1 text-left" data-testid="capture-optin" data-mode={real ? "real" : "synthetic"}>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3">
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={help} className="size-5 shrink-0 accent-[rgb(var(--c-accent))]" />
        <span className="text-sm font-medium text-ink">
          {real ? `Keep copies of this page's scripts and styles for ${hours} hours` : <>Keep this scan&apos;s scripts and styles for {hours} hours</>}
        </span>
      </label>
      {compact ? (
        <details className="ml-8 pb-1 text-xs text-muted">
          <summary className="flex min-h-9 cursor-pointer select-none items-center hover:text-ink">What this keeps</summary>
          <p id={help} className="pb-2 leading-relaxed">
            {text}
          </p>
        </details>
      ) : (
        <p id={help} className="ml-8 pb-2 text-xs leading-relaxed text-muted">
          {text}
        </p>
      )}
    </div>
  );
}
