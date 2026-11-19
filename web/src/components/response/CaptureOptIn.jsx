import { useId } from "react";

// The explicit opt-in for keeping a scan's scripts and stylesheets. It appears only for a signed-in visitor who has typed
// an address that is one of the test fixtures the server announced (so a normal visitor never sees it), it starts
// unchecked every time, and it is never remembered. Ticking it asks; the server decides, and refuses anything that is not a
// fixture however this is set.
//
// compact: once a result is showing, the long explanation folds away (it is still one click away, and always in the page
// for screen readers through aria-describedby).
export function CaptureOptIn({ checked, onChange, limits, compact = false }) {
  const id = useId();
  const help = `${id}-help`;
  const hours = limits?.ttlHours ?? 24;
  const text = (
    <>
      Test fixtures only. Saves the decoded text of up to {limits?.bodies ?? 50} JavaScript and CSS files ({limits?.scanMiB ?? 2} MiB in total) so you can read them in each request&apos;s Response tab.
      Only you can see them. They are deleted after {hours} hours, or sooner if you delete them or the scan. Files sent with cookies or marked private are skipped. Masking is best effort: a
      saved file can still hold secrets.
    </>
  );
  return (
    <div className="mt-3 rounded-lg border border-border bg-surface px-3 py-1 text-left" data-testid="capture-optin">
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3">
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={help} className="size-5 shrink-0 accent-[rgb(var(--c-accent))]" />
        <span className="text-sm font-medium text-ink">Keep this scan&apos;s scripts and styles for {hours} hours</span>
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
