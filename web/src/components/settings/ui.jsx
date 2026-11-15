import { useId } from "react";
import { Loader2 } from "lucide-react";

// Shared pieces for the settings tabs: button styles, a setting row
// (label + one-sentence help + control), and the native controls in desk dress.

export const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200";
const press = "transition duration-[120ms] active:scale-[.97] motion-reduce:active:scale-100 disabled:opacity-50 disabled:cursor-not-allowed";
const base = `inline-flex items-center justify-center gap-2 min-h-10 px-4 rounded-lg text-sm text-center ${press} ${focus}`;

export const btn = `${base} border border-edge text-zinc-200 hover:border-zinc-600 hover:text-zinc-100`;
export const primary = `${base} bg-cyan-200 text-[#062a30] font-display font-bold hover:bg-cyan-100`;
export const danger = `${base} border border-rose-300/50 text-rose-100 hover:border-rose-300`;
export const field = `h-10 px-3 rounded-md border border-zinc-600 bg-desk font-mono text-sm text-zinc-100 ${focus}`;
export const link = `text-cyan-200 underline underline-offset-2 hover:text-cyan-100 rounded-sm ${focus}`;
export const chipLabel =
  "inline-flex items-center h-7 px-3 rounded-full border border-edge bg-bar font-mono text-[11px] uppercase tracking-[0.08em] text-zinc-400";

const rowClass =
  "grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-8 border-t-2 border-dotted border-edge first:border-t-0 first:pt-0";

export function Spinner() {
  return (
    <div className="py-10 grid place-items-center text-zinc-500">
      <Loader2 className="motion-safe:animate-spin" aria-label="Loading" />
    </div>
  );
}

// `id` is the control's id; the help text gets `${id}-help` for aria-describedby.
export function Row({ id, label, help, children }) {
  return (
    <div className={rowClass}>
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-zinc-100">
          {label}
        </label>
        {help && (
          <p id={`${id}-help`} className="mt-1 max-w-prose text-sm text-zinc-400">
            {help}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

// A native checkbox drawn as a switch; the zinc-600 border keeps 3:1 when off.
export function Toggle({ label, help, checked, onChange, disabled }) {
  const id = useId();
  return (
    <Row id={id} label={label} help={help}>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={help ? `${id}-help` : undefined}
        className={`relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full border border-zinc-600 bg-desk transition-colors
          before:absolute before:left-[3px] before:top-[3px] before:size-5 before:rounded-full before:bg-zinc-400 before:transition-transform
          checked:border-cyan-200 checked:bg-cyan-200 checked:before:translate-x-[20px] checked:before:bg-[#062a30]
          motion-reduce:before:transition-none disabled:cursor-not-allowed disabled:opacity-50 ${focus}`}
      />
    </Row>
  );
}

// A segmented choice: native radios (arrow keys work), styled as chips.
export function Choice({ label, help, value, options, onChange }) {
  const id = useId();
  return (
    <div className={rowClass}>
      <div className="min-w-0">
        <div id={`${id}-label`} className="text-sm font-medium text-zinc-100">
          {label}
        </div>
        {help && (
          <p id={`${id}-help`} className="mt-1 max-w-prose text-sm text-zinc-400">
            {help}
          </p>
        )}
      </div>
      <div role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={help ? `${id}-help` : undefined} className="flex flex-wrap gap-2">
        {options.map(([v, text]) => (
          <label key={String(v)} className="cursor-pointer">
            <input type="radio" name={id} checked={value === v} onChange={() => onChange(v)} className="peer sr-only" />
            <span
              className="inline-flex h-10 items-center rounded-md border border-zinc-600 px-3 font-mono text-xs text-zinc-300 transition-colors hover:text-zinc-100
                peer-checked:border-cyan-200 peer-checked:bg-cyan-200/10 peer-checked:text-zinc-100
                peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cyan-200"
            >
              {text}
            </span>
          </label>
        ))}
      </div>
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
        className={`${field} w-24`}
      />
      <span className="text-sm text-zinc-500">
        {unit} ({min}–{max})
      </span>
    </Row>
  );
}
