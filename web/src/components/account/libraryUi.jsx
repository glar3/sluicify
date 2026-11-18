import { useId, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Calendar, ChevronDown, Search } from "lucide-react";
import { Button, Input } from "glisse";
import { dialogClass, enter, overlayClass } from "../settings/ui.jsx";
import { ChipRow, FiltersControl } from "../Toolbar.jsx";
import { giveBack } from "./shared.jsx";
import { dateProblem, nameProblem } from "./libraryLogic.js";

// The pieces My scans and Share links have in common, so they read as one product: the page heading
// with its one action, the search and Filters row with its chips, collapsible group sections, the
// three-row item, the date range, the empty states and the one-field dialog.

export const selectClass = "h-11 fine:h-9 w-full rounded-md border border-strong bg-surface px-3 text-sm text-ink hover:bg-raised";

// The title on the left, the page's one action (New group) opposite it on the same row.
export function PageHeader({ title, action }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h1 className="min-w-0 truncate font-display text-xl font-semibold tracking-tight text-ink sm:text-[28px]">{title}</h1>
      {action}
    </div>
  );
}

// Search and Filters on one row, the applied filters as chips under it. Clear all appears only when
// the page passes onClearAll (so it is never a second copy of an empty state's own action).
export function LibraryToolbar({ label, typed, setTyped, phone, chips, panel, onClearAll }) {
  return (
    <>
      <div className="mt-4 flex items-center gap-2 sm:gap-3">
        <Input
          type="search"
          aria-label={label}
          icon={<Search size={14} aria-hidden />}
          value={typed}
          onValueChange={setTyped}
          placeholder={label}
          className="h-11 min-w-0 flex-1 text-sm sm:h-10"
          style={{ maxWidth: "none" }}
        />
        <FiltersControl phone={phone} chips={chips} renderBody={panel} />
      </div>
      {chips.length > 0 && <ChipRow chips={chips} onClearAll={onClearAll} />}
    </>
  );
}

// One group (or Ungrouped) of items. The heading folds the section; `menu` is the group's actions.
export function LibrarySection({ section, expanded, onToggle, menu, emptyText, children }) {
  return (
    <section aria-labelledby={`sec-${section.id}`}>
      {section.named && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={`body-${section.id}`}
            onClick={onToggle}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
          >
            <ChevronDown size={16} aria-hidden className={`shrink-0 text-faint transition-transform motion-reduce:transition-none ${expanded ? "" : "-rotate-90"}`} />
            <h2 id={`sec-${section.id}`} className="truncate font-display text-base font-semibold tracking-tight text-ink">
              {section.name}
            </h2>
          </button>
          {menu}
        </div>
      )}
      <div id={`body-${section.id}`} hidden={!expanded} className={section.named ? "mt-2" : ""}>
        {section.rows.length === 0 ? (
          <p className="px-1 py-3 text-sm text-muted">{emptyText}</p>
        ) : (
          <div className="win">
            <ul className="divide-y divide-border/60">{children}</ul>
          </div>
        )}
      </div>
    </section>
  );
}

// A calm, ordinary "nothing here" panel: the width of the list, left aligned, no icon, one action.
export function EmptyState({ title, children, action }) {
  return (
    <section role="status" className="win px-4 py-6 sm:px-6 sm:py-8">
      <h2 className="font-display text-base font-semibold tracking-tight text-ink">{title}</h2>
      <p className="mt-1 text-sm text-muted">{children}</p>
      {action && <div className="mt-4">{action}</div>}
    </section>
  );
}

// An item: three rows on desktop (name and actions, website and time, link and expiry), stacked in
// the same order on a phone. `foot` empty hides the third row on a phone only.
export function LibraryRow({ rowId, tone = "", title, titleHint, actions, line, time, foot, footTime, children }) {
  const meta = "items-center py-1 text-sm sm:min-h-11 sm:py-0";
  return (
    <li data-row={rowId} className={`p-4 transition-colors hover:bg-wash/5 focus-within:bg-wash/5 sm:p-6 ${tone}`}>
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6">
        <h3 className="flex min-h-11 min-w-0 items-center text-base font-semibold text-ink sm:col-start-1 sm:row-start-1">
          <span className="truncate" title={titleHint}>
            {title}
          </span>
        </h3>
        <div className="mt-2 flex items-center gap-2 sm:col-start-2 sm:row-start-1 sm:mt-0 sm:justify-end">{actions}</div>
        <div className={`${meta} flex min-w-0 font-mono text-xs text-muted sm:col-start-1 sm:row-start-2`}>{line}</div>
        <div className={`${meta} flex text-muted sm:col-start-2 sm:row-start-2 sm:justify-end`}>{time}</div>
        <div className={`${meta} ${foot ? "flex" : "hidden sm:flex"} min-w-0 sm:col-start-1 sm:row-start-3`}>{foot}</div>
        <div className={`${meta} flex text-muted sm:col-start-2 sm:row-start-3 sm:justify-end`}>{footTime}</div>
      </div>
      {children}
    </li>
  );
}

// From and To: stacked, full width, each with a visible label on a phone, side by side from sm up.
// Native date inputs (the platform picker), shrinkable so they can never overlap or leave the sheet.
// Values are plain YYYY-MM-DD strings, so no time zone can shift a day.
export function DateRange({ from, to, onFrom, onTo }) {
  const id = useId();
  const problem = dateProblem(from, to);
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        <DateField id={`${id}-from`} label="From" value={from} onChange={onFrom} max={to || undefined} invalid={Boolean(problem)} describedBy={problem ? `${id}-err` : undefined} />
        <DateField id={`${id}-to`} label="To" value={to} onChange={onTo} min={from || undefined} invalid={Boolean(problem)} describedBy={problem ? `${id}-err` : undefined} />
      </div>
      {problem && (
        <p id={`${id}-err`} role="alert" className="mt-2 text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  );
}

function DateField({ id, label, value, onChange, min, max, invalid, describedBy }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted">
        {label}
      </label>
      <div className="relative min-w-0">
        <input
          id={id}
          type="date"
          value={value}
          min={min}
          max={max}
          data-empty={value ? "false" : "true"}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
          className={`date-field ${selectClass} pr-10`}
        />
        {/* Only a cue: it never takes a tap (the whole input is the picker target). */}
        {!value && (
          <span aria-hidden="true" className="date-cue pointer-events-none absolute inset-y-0 left-3 items-center text-sm text-faint">
            Choose date
          </span>
        )}
        <Calendar size={16} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
      </div>
    </div>
  );
}

// A one-field dialog: rename a scan or a link, name or rename a group.
export function TextDialog({ title, label, help, initial, confirm, optional = false, limit = 80, onSubmit, onClose, returnTo }) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const problem = nameProblem(text, { optional, limit });
  const changed = text.trim() !== initial.trim();

  async function submit(e) {
    e.preventDefault();
    if (problem || saving || !changed) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(text.trim());
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content ref={enter} aria-describedby={help ? `${id}-help` : undefined} onCloseAutoFocus={(e) => (e.preventDefault(), giveBack(returnTo))} className={`${dialogClass} focus:outline-none`}>
          <form onSubmit={submit} className="space-y-4 p-5">
            <Dialog.Title className="font-display text-lg font-semibold text-ink">{title}</Dialog.Title>
            <div className="space-y-2">
              <label htmlFor={id} className="text-sm font-medium text-ink">
                {label}
              </label>
              <Input
                id={id}
                value={text}
                onValueChange={setText}
                maxLength={limit * 2}
                aria-invalid={problem && text ? true : undefined}
                aria-describedby={[help && `${id}-help`, error && `${id}-err`].filter(Boolean).join(" ") || undefined}
                style={{ maxWidth: "none" }}
              />
              {help && (
                <p id={`${id}-help`} className="text-sm text-muted">
                  {help}
                </p>
              )}
              {problem && text && <p className="text-sm text-danger">{problem}</p>}
              {error && (
                <p id={`${id}-err`} role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Dialog.Close asChild>
                <Button type="button">Cancel</Button>
              </Dialog.Close>
              <Button type="submit" variant="filled" disabled={Boolean(problem) || !changed || saving}>
                {saving ? "Saving…" : confirm}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
