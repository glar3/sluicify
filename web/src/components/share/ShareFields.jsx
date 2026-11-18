import { useId } from "react";
import { Input, Switch } from "glisse";
import { formatDate } from "../../lib.js";
import { MAX_HOURS, MIN_HOURS, durationOptions, hoursOf, hoursProblem, lifetime } from "./logic.js";

// The settings a share link has, shared by "Share report" (new link) and the editor for an existing link:
// how long it lasts, whether it shows the page screenshot, whether it shows the owner's display name.
// value: { choice, custom, screenshot, showName }.
const row = "grid gap-2 border-t border-border py-4 first:border-t-0 first:pt-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6";
const select = "h-11 fine:h-9 w-full rounded-md border border-strong bg-surface px-3 text-sm text-ink hover:bg-raised sm:w-48";

export function ShareFields({ value, onChange, defaultHours, keepLabel, keepNote, scanExpiresAt, screenshotAvailable = true, name }) {
  const id = useId();
  const options = durationOptions(defaultHours, { keep: keepLabel });
  const problem = hoursProblem(value);
  const hours = hoursOf(value);
  const cut = typeof hours === "number" ? lifetime(hours, scanExpiresAt) : null;
  return (
    <div>
      <div className={row}>
        <label htmlFor={`${id}-expires`} className="text-sm font-medium text-ink">
          Expires after
        </label>
        <select id={`${id}-expires`} value={value.choice} onChange={(e) => onChange({ choice: e.target.value })} className={select}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {value.choice === "custom" && (
          <div className="sm:col-span-2">
            <div className="flex items-center gap-2">
              <Input
                aria-label="Custom lifetime in hours"
                type="number"
                inputMode="numeric"
                min={MIN_HOURS}
                max={MAX_HOURS}
                step={1}
                value={value.custom}
                onValueChange={(v) => onChange({ custom: v })}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? `${id}-err` : undefined}
                className="tabular-nums"
                style={{ width: "8.5rem" }}
              />
              <span className="text-sm text-muted">hours (up to {MAX_HOURS})</span>
            </div>
            {problem && (
              <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-danger">
                {problem}
              </p>
            )}
          </div>
        )}
        {value.choice === "keep" && keepNote && <p className="text-xs text-muted sm:col-span-2">{keepNote}</p>}
        {cut?.clamped && (
          <p className="text-xs text-muted sm:col-span-2">Ends {formatDate(cut.endsAt)}, when this scan is deleted.</p>
        )}
      </div>

      <div className={row}>
        <span id={`${id}-shot`} className="text-sm font-medium text-ink">
          Include page screenshot
        </span>
        <div className="flex items-center gap-3">
          {!screenshotAvailable && <span className="text-xs text-muted">No screenshot saved</span>}
          <Switch aria-labelledby={`${id}-shot`} checked={screenshotAvailable && value.screenshot} disabled={!screenshotAvailable} onCheckedChange={(screenshot) => onChange({ screenshot })} />
        </div>
      </div>

      <div className={row}>
        <span id={`${id}-name`} className="text-sm font-medium text-ink">
          Show my display name
        </span>
        <div className="flex items-center gap-3">
          {!name && (
            <a href="/settings/profile" className="text-xs text-accent underline underline-offset-2">
              Set a name first
            </a>
          )}
          <Switch aria-labelledby={`${id}-name`} checked={Boolean(name) && value.showName} disabled={!name} onCheckedChange={(showName) => onChange({ showName })} />
        </div>
      </div>
    </div>
  );
}

// "Anyone with the link can view this report. Saved copies cannot be recalled."
export function ShareWarning() {
  return (
    <p role="note" className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-ink">
      Anyone with the link can view this report. Saved copies cannot be recalled.
    </p>
  );
}
