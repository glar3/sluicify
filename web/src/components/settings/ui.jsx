import { useId } from "react";
import { Loader2 } from "lucide-react";
import { SegmentedControl, Switch } from "glisse";

// Shared pieces for the settings tabs and the dialogs: button styles, a setting
// row (label + one-sentence help + control), and the form controls, all on the
// semantic tokens so both themes read correctly.

// The global :focus-visible ring (2px, offset 2px) covers focus; kept as an
// export so older imports keep working.
export const focus = "";

export const btn = "btn-secondary";
export const primary = "btn-primary";
export const danger = "btn bg-surface border border-danger/50 text-danger hover:bg-danger/10";
export const field = "h-10 px-3 rounded-lg border border-strong bg-raised font-mono text-sm text-ink placeholder:text-faint";
export const link = "text-accent underline underline-offset-2 hover:text-accent-hover rounded-sm";
export const heading = "font-display text-lg font-semibold tracking-tight text-ink";

// Dialog dress shared by the sign-in and share dialogs: overlay, panel and the
// 200ms scale .98 -> 1 + fade entrance (fade only under reduced motion).
export const overlayClass = "fixed inset-0 z-50 bg-black/60";
export const dialogClass =
  "win float-layer fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto";
export function enter(el) {
  if (!el?.animate) return;
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  el.animate(calm ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, scale: 0.98 }, { opacity: 1, scale: 1 }], {
    duration: 200,
    easing: "cubic-bezier(.2,0,0,1)",
  });
}

// Glisse splits a segmented control into equal slots of --lg-tab-width: size them to the longest label.
// On a phone the slots shrink so the control never outgrows the 100vw minus gutters.
export const slots = (labels) => ({
  "--lg-tab-width": `min(${Math.max(...labels.map((l) => String(l).length)) * 7.5 + 28}px, calc((100vw - 68px) / ${labels.length}))`,
  width: "fit-content",
  maxWidth: "100%",
  minWidth: 0,
});

const rowClass = "grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8 border-t border-border first:border-t-0 first:pt-0";

export function Spinner() {
  return (
    <div className="py-10 grid place-items-center text-muted">
      <Loader2 className="motion-safe:animate-spin" aria-label="Loading" />
    </div>
  );
}

// `id` is the control's id; the help text gets `${id}-help` for aria-describedby.
// `stack` puts the controls under the label, for rows with too many to sit beside it.
export function Row({ id, label, help, stack, children }) {
  return (
    <div className={stack ? "grid gap-3" : rowClass}>
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {help && (
          <p id={`${id}-help`} className="mt-1 max-w-prose text-sm text-muted">
            {help}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export function Toggle({ label, help, checked, onChange, disabled }) {
  const id = useId();
  return (
    <Row id={id} label={label} help={help}>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-describedby={help ? `${id}-help` : undefined} />
    </Row>
  );
}

const sentence = (s) => (typeof s === "string" && s ? s[0].toUpperCase() + s.slice(1) : s);

// A segmented choice: Glisse's segmented control (arrow keys work).
export function Choice({ label, help, value, options, onChange }) {
  const id = useId();
  return (
    <div className={rowClass}>
      <div className="min-w-0">
        <div id={`${id}-label`} className="text-sm font-medium text-ink">
          {label}
        </div>
        {help && (
          <p id={`${id}-help`} className="mt-1 max-w-prose text-sm text-muted">
            {help}
          </p>
        )}
      </div>
      <SegmentedControl
        aria-labelledby={`${id}-label`}
        aria-describedby={help ? `${id}-help` : undefined}
        items={options.map(([v, text]) => ({ value: String(v), label: sentence(text) }))}
        value={String(value)}
        onValueChange={(v) => onChange(options.find(([o]) => String(o) === v)[0])}
        style={slots(options.map(([, text]) => text))}
      />
    </div>
  );
}

export function NumberRow({ label, help, value, onChange, min, max, unit }) {
  const id = useId();
  return (
    <Row id={id} label={label} help={help}>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={help ? `${id}-help` : undefined}
        className={`${field} w-24 tabular-nums`}
      />
      <span className="text-sm text-muted tabular-nums">
        {unit} ({min}–{max})
      </span>
    </Row>
  );
}
