import { useCallback, useId, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2 } from "lucide-react";
import { Button, Input, SegmentedControl, Switch } from "glisse";
import { presetKey, rangeNote, wholeNumberProblem } from "./logic.js";

// Shared pieces for the settings tabs and the dialogs: button styles, a setting
// row (label + one-sentence help + control), and the form controls, all on the
// semantic tokens so both themes read correctly.

export const btn = "btn-secondary";
export const primary = "btn-primary";
export const danger = "btn bg-surface border border-danger/50 text-danger hover:bg-danger/10";
// A text-weight action for things that should not compete with the main one (Remove name, Back).
export const quiet = "inline-flex h-11 fine:h-8 items-center rounded-md px-2 text-sm text-muted underline underline-offset-2 hover:text-ink";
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
export const slots = (labels, gutter = 68) => ({
  "--lg-tab-width": `min(${Math.max(...labels.map((l) => String(l).length)) * 7.5 + 28}px, calc((100vw - ${gutter}px) / ${labels.length}))`,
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

// The switch alone, for a Row that supplies the label and help text.
export function SwitchControl({ id, checked, onChange, disabled, describedBy }) {
  return <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-describedby={describedBy} />;
}

export function Toggle({ label, help, checked, onChange, disabled }) {
  const id = useId();
  return (
    <Row id={id} label={label} help={help}>
      <SwitchControl id={id} checked={checked} disabled={disabled} onChange={onChange} describedBy={help ? `${id}-help` : undefined} />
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

// A titled group inside a panel: a quiet heading, then rows. Groups are separated by a divider.
export function Section({ title, help, children }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-border pt-6 first:border-t-0 first:pt-0">
      <h2 id={id} className="font-mono text-xs uppercase tracking-wider text-faint">
        {title}
      </h2>
      {help && <p className="mt-2 max-w-prose text-sm text-muted">{help}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

// One short sentence of feedback under a control: errors are announced at once, the rest politely.
export function Feedback({ tone = "ok", id, children }) {
  if (!children) return null;
  const colour = { ok: "text-muted", busy: "text-faint", error: "text-danger" }[tone];
  return (
    <p id={id} role={tone === "error" ? "alert" : "status"} className={`text-sm ${colour}`}>
      {children}
    </p>
  );
}

// The one Save button of a form that saves explicitly. Disabled until there is a valid change,
// so "Save changes" always means something. `status` is { tone, text } or null.
export function SaveRow({ canSave, saving, status, label = "Save changes", onReset, resettable }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
      <Button variant="filled" type="submit" disabled={!canSave}>
        {saving && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden />}
        {saving ? "Saving" : label}
      </Button>
      {resettable && (
        <button type="button" onClick={onReset} className={quiet}>
          Discard changes
        </button>
      )}
      <Feedback tone={status?.tone}>{status?.text}</Feedback>
    </div>
  );
}

// A number with presets: [value, label] buttons plus "Custom", and a number field with its unit
// beside them. Choosing a preset writes its number; typing a number that equals a preset selects
// that preset, any other valid number selects Custom. `value` is the field's text, so a half-typed
// number is never thrown away. Range and problems are announced with the field.
export function PresetNumber({ label, help, value, onChange, presets, unit, unitLabel, min, max, problem }) {
  const id = useId();
  const field = useRef(null);
  const selected = presetKey(value, presets);
  const note = rangeNote(min, max, unitLabel ?? unit);
  const described = [help && `${id}-help`, `${id}-range`, problem && `${id}-err`].filter(Boolean).join(" ");
  const items = [...presets.map(([v, text]) => ({ value: String(v), label: text })), { value: "custom", label: "Custom" }];
  return (
    <div className="py-5 border-t border-border first:border-t-0 first:pt-0">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      {help && (
        <p id={`${id}-help`} className="mt-1 max-w-prose text-sm text-muted">
          {help}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-3">
        <SegmentedControl
          aria-label={`${label}: presets`}
          items={items}
          value={selected}
          onValueChange={(v) => {
            if (v === "custom") field.current?.focus();
            else onChange(v);
          }}
          style={slots(items.map((i) => i.label), 48)}
        />
        <div className="flex items-center gap-2">
          <Input
            ref={field}
            id={id}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={1}
            value={String(value)}
            onValueChange={onChange}
            aria-invalid={problem ? true : undefined}
            aria-describedby={described}
            className="tabular-nums"
            style={{ width: "8.5rem" }}
          />
          <span className="text-sm text-muted">{unit}</span>
        </div>
      </div>
      <p id={`${id}-range`} className="mt-2 text-xs text-muted">
        {note}
      </p>
      {problem && (
        <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}

// Ask first, then act. Returns [ask, dialog]: render `dialog` once, and `await ask({...})` gives
// true or false. A real dialog: focus moves in, Escape cancels, focus returns to the button.
export function useConfirm() {
  const [req, setReq] = useState(null);
  const ask = useCallback((options) => new Promise((resolve) => setReq({ ...options, resolve, opener: document.activeElement })), []);
  const finish = (answer) => {
    req.resolve(answer);
    setReq(null);
  };
  const dialog = req && (
    <Dialog.Root open onOpenChange={(open) => !open && finish(false)}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content
          ref={enter}
          onCloseAutoFocus={(e) => {
            e.preventDefault(); // there is no trigger to return to: go back to the control that asked
            req.opener?.focus?.();
          }}
          className={`${dialogClass} focus:outline-none`}
        >
          <div className="space-y-3 p-5">
            <Dialog.Title className="font-display text-lg font-semibold text-ink">{req.title}</Dialog.Title>
            <Dialog.Description className="text-sm text-muted">{req.body}</Dialog.Description>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Dialog.Close asChild>
                <button type="button" className={btn}>
                  Cancel
                </button>
              </Dialog.Close>
              <button type="button" onClick={() => finish(true)} className={req.destructive ? danger : primary}>
                {req.confirm}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
  return [ask, dialog];
}

export { wholeNumberProblem };
