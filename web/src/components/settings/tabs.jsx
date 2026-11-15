import { useId, useRef, useState } from "react";
import { api } from "../../api.js";
import { PROVIDERS, signOut } from "../AccountMenu.jsx";
import { dropLocal, formatDate, partitionOf, plural } from "../../lib.js";
import { Choice, NumberRow, Row, Toggle, btn, chipLabel, danger, field, focus, link, primary } from "./ui.jsx";

// Each tab gets { me, save }. save(fn, { done, reload }) runs fn, reports
// "saving / saved / not saved" in the settings window's live region, refetches
// `me` on success, and returns the error (or null).

// Preferences save one key at a time, optimistically; on failure the control
// goes back to what the server last said.
function usePrefs(me, save) {
  const [prefs, setPrefs] = useState(me.user.prefs);
  async function change(key, value) {
    setPrefs((p) => ({ ...p, [key]: value }));
    if (await save(() => api.updatePrefs({ [key]: value }))) setPrefs((p) => ({ ...p, [key]: me.user.prefs[key] }));
  }
  return [prefs, change, setPrefs];
}

export function ProfileTab({ me, save }) {
  const u = me.user;
  const id = useId();
  const [name, setName] = useState(u.displayName ?? "");
  const [error, setError] = useState(null);

  async function submit(value) {
    const err = await save(() => api.updateProfile(value));
    setError(err?.message ?? null);
    if (!err && value === null) setName("");
  }

  const stats = [
    ["member since", formatDate(u.createdAt)],
    ["sign-ins", u.identities.length],
    ["signed in on", plural(u.sessions, "browser")],
  ];
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(name.trim() || null);
        }}
      >
        <Row id={id} label="display name" help="Shown in the menu, and on a share only if you choose. 2 to 40 characters.">
          <input
            id={id}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoComplete="nickname"
            placeholder="no name set"
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-help${error ? ` ${id}-err` : ""}`}
            className={`${field} w-full sm:w-56 font-body placeholder:text-zinc-600`}
          />
          <button type="submit" className={primary}>
            save name
          </button>
          {u.displayName && (
            <button type="button" onClick={() => submit(null)} className={btn}>
              remove name
            </button>
          )}
          {error && (
            <p id={`${id}-err`} className="w-full text-sm text-rose-200">
              {error}
            </p>
          )}
        </Row>
      </form>
      <dl className="mt-6 grid gap-3 sm:grid-cols-3">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-edge bg-panel p-3">
            <dt className="font-mono text-[11px] uppercase tracking-[0.08em] text-zinc-500">{k}</dt>
            <dd className="mt-1 text-zinc-100">{v}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function ExperienceTab({ me, save }) {
  const [prefs, change, setPrefs] = usePrefs(me, save);
  const volumeId = useId();
  const timer = useRef();
  const volume = prefs.narratorVolume;

  return (
    <>
      <Toggle label="narrator" help="Curious reads the welcome and the tour aloud." checked={prefs.narrator} onChange={(v) => change("narrator", v)} />
      <Row id={volumeId} label="narrator volume" help="How loud Curious speaks.">
        <input
          id={volumeId}
          type="range"
          min={0}
          max={1}
          step={0.1}
          value={volume}
          aria-valuetext={`${Math.round(volume * 100)}%`}
          aria-describedby={`${volumeId}-help`}
          onChange={(e) => {
            const v = Number(e.target.value);
            setPrefs((p) => ({ ...p, narratorVolume: v }));
            // Save once the slider settles, not on every step of a drag.
            clearTimeout(timer.current);
            timer.current = setTimeout(() => change("narratorVolume", v), 400);
          }}
          className={`w-44 accent-cyan-200 rounded-sm ${focus}`}
        />
        <span className="w-10 text-right font-mono text-xs text-zinc-400" aria-hidden>
          {Math.round(volume * 100)}%
        </span>
      </Row>
      <Choice
        label="narrator speed"
        help="How fast Curious talks."
        value={prefs.narratorSpeed}
        options={[
          [0.9, "slower"],
          [1, "normal"],
          [1.1, "faster"],
        ]}
        onChange={(v) => change("narratorSpeed", v)}
      />
      <Choice
        label="reduce motion"
        help="System follows your device setting; on keeps things still."
        value={prefs.reduceMotion}
        options={[
          ["system", "system"],
          ["on", "on"],
          ["off", "off"],
        ]}
        onChange={(v) => change("reduceMotion", v)}
      />
      <Choice
        label="density"
        help="Compact fits more rows on screen."
        value={prefs.density}
        options={[
          ["comfortable", "comfortable"],
          ["compact", "compact"],
        ]}
        onChange={(v) => change("density", v)}
      />
      <Choice
        label="after a scan, open"
        help="The tab you land on when a scan finishes."
        value={prefs.defaultTab}
        options={["verdict", "requests", "media", "cookies"].map((t) => [t, t])}
        onChange={(v) => change("defaultTab", v)}
      />
      <Choice
        label="requests view"
        help="Show requests as a list or as a grid of tiles."
        value={prefs.requestsView}
        options={[
          ["list", "list"],
          ["grid", "grid"],
        ]}
        onChange={(v) => change("requestsView", v)}
      />
      <Toggle
        label="keyboard shortcuts"
        help="Single keys like / and j k on a report. Turn off if they get in the way."
        checked={prefs.shortcuts}
        onChange={(v) => change("shortcuts", v)}
      />
    </>
  );
}

export function ScansTab({ me, save }) {
  const b = me.settingsBounds;
  const s = me.user.settings;
  const start = { fresh: String(Math.round(s.freshSeconds / 60)), days: String(s.historyDays) };
  const [fresh, setFresh] = useState(start.fresh);
  const [days, setDays] = useState(start.days);

  function submit(e) {
    e.preventDefault();
    // Only send what changed: minutes round, so an untouched field could drift.
    const patch = {};
    if (fresh !== start.fresh) patch.freshSeconds = Number(fresh) * 60;
    if (days !== start.days) patch.historyDays = Number(days);
    if (!Object.keys(patch).length) return;
    if (patch.historyDays < s.historyDays && !window.confirm(`Saved scans older than ${patch.historyDays} days, and their share links, will be deleted now. Delete them?`))
      return;
    save(() => api.updateSettings(patch));
  }

  return (
    <form onSubmit={submit}>
      <NumberRow
        label="reuse a recent scan"
        help="Open a scan this many minutes old instead of scanning again. 0 always scans fresh."
        value={fresh}
        onChange={setFresh}
        min={b.freshSeconds.min / 60}
        max={b.freshSeconds.max / 60}
        unit="min"
      />
      <NumberRow
        label="keep saved scans"
        help="Each saved scan, and its share links, is deleted this many days after it was made."
        value={days}
        onChange={setDays}
        min={b.historyDays.min}
        max={b.historyDays.max}
        unit="days"
      />
      <p className="mt-2 rounded-lg bg-amber-100 p-4 text-sm text-zinc-900 lg:-rotate-[0.5deg]">
        <span className="mr-2 font-mono text-[11px] uppercase tracking-[0.08em] text-zinc-600">rule</span>
        Shorter applies to the scans you already have, right now. Longer only applies to new scans.
      </p>
      <button type="submit" className={`${primary} mt-6`}>
        save
      </button>
    </form>
  );
}

export function SharingTab({ me, save }) {
  const b = me.settingsBounds.shareHours;
  const [prefs, change] = usePrefs(me, save);
  const [hours, setHours] = useState(String(me.user.settings.shareHours));
  const named = Boolean(me.user.displayName);

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(() => api.updateSettings({ shareHours: Number(hours) }));
        }}
      >
        <NumberRow
          label="new links last"
          help="A new share link ends by itself after this long. You can end one sooner."
          value={hours}
          onChange={setHours}
          min={b.min}
          max={b.max}
          unit="hours"
        />
        <button type="submit" className={`${primary} mb-6`}>
          save
        </button>
      </form>
      <div className="border-t-2 border-dotted border-edge pt-4">
        <Toggle
          label="include the screenshot"
          help="New share links show the page screenshot. You can still turn it off per link."
          checked={prefs.shareScreenshot}
          onChange={(v) => change("shareScreenshot", v)}
        />
        <Toggle
          label="show my name"
          help={
            named ? (
              "New share links say they came from you, not from “someone”."
            ) : (
              <>
                Set a display name in{" "}
                <a href="/settings/profile" className={link}>
                  profile
                </a>{" "}
                first.
              </>
            )
          }
          checked={named && prefs.shareShowName}
          disabled={!named}
          onChange={(v) => change("shareShowName", v)}
        />
        <div className="border-t-2 border-dotted border-edge pt-4">
          <a href="/shares" className={btn}>
            your live links
          </a>
        </div>
      </div>
    </>
  );
}

const LINK_NOTICES = {
  ok: "Linked.",
  taken: "That account is already linked to a different Sluicify account, so it can't be added here.",
  failed: "Linking didn't complete. Try again.",
};

export function SecurityTab({ me, save }) {
  const u = me.user;
  const onlyId = useId();
  const [notice] = useState(() => LINK_NOTICES[new URLSearchParams(window.location.search).get("link")]);
  const linked = new Set(u.identities.map((i) => i.provider));
  const last = u.identities.length < 2;

  function remove(provider) {
    if (!window.confirm(`Remove ${PROVIDERS[provider] ?? provider}? You can add it again later.`)) return;
    save(() => api.unlink(provider), { done: "removed" });
  }
  async function signOutEverywhere() {
    if (!(await save(() => api.logoutAll(), { done: "signing out", reload: false }))) signOut(u);
  }

  return (
    <>
      {notice && (
        <p role="status" className="mb-4 rounded-lg border border-edge bg-panel p-3 text-sm text-zinc-100">
          {notice}
        </p>
      )}
      <h2 className={chipLabel}>sign-ins</h2>
      <ul className="mt-3">
        {u.identities.map((i) => (
          <li key={i.provider} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 border-t-2 border-dotted border-edge first:border-t-0">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-zinc-100">{PROVIDERS[i.provider] ?? i.provider}</div>
              <div className="truncate font-mono text-xs text-zinc-400">{i.label}</div>
              {i.linkedAt && <div className="font-mono text-[11px] text-zinc-500">linked {formatDate(i.linkedAt)}</div>}
            </div>
            <button
              type="button"
              onClick={() => remove(i.provider)}
              disabled={last}
              aria-describedby={last ? onlyId : undefined}
              className={btn}
              aria-label={`remove ${PROVIDERS[i.provider] ?? i.provider}`}
            >
              remove
            </button>
          </li>
        ))}
      </ul>
      {last && (
        <p id={onlyId} className="text-sm text-zinc-400">
          This is your only way to sign in, so it can&apos;t be removed. Add another first.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {me.signIn.available
          .filter((p) => !linked.has(p))
          .map((p) => (
            <a key={p} href={`/auth/${p}/start?purpose=link`} className={btn}>
              add {PROVIDERS[p] ?? p}
            </a>
          ))}
      </div>

      <h2 className={`${chipLabel} mt-8`}>sessions</h2>
      <div className="mt-3">
        <Row id={`${onlyId}-out`} label={`signed in on ${plural(u.sessions, "browser")}`} help="Signing out everywhere ends every session, this one included.">
          <button id={`${onlyId}-out`} type="button" onClick={signOutEverywhere} aria-describedby={`${onlyId}-out-help`} className={btn}>
            sign out everywhere
          </button>
        </Row>
      </div>
    </>
  );
}

export function DataTab({ me, save }) {
  const id = useId();
  function clearAll() {
    if (!window.confirm("Delete every saved scan? All your share links stop working right away. This can't be undone.")) return;
    save(
      async () => {
        await api.clearScans();
        await dropLocal(partitionOf(me.user));
      },
      { done: "scans deleted" },
    );
  }
  return (
    <>
      <Row id={`${id}-dl`} label="download my data" help="Everything we hold about your account, as one JSON file. Screenshots are left out.">
        <a id={`${id}-dl`} href="/api/me/export" download aria-describedby={`${id}-dl-help`} className={primary}>
          download my data
        </a>
      </Row>
      <Row id={`${id}-list`} label="my scans" help="See each saved scan and when it will be deleted.">
        <a id={`${id}-list`} href="/history" aria-describedby={`${id}-list-help`} className={btn}>
          open my scans
        </a>
      </Row>
      <Row id={`${id}-clear`} label="delete all saved scans" help="Removes every saved scan now, and their share links stop working. Your account stays.">
        <button id={`${id}-clear`} type="button" onClick={clearAll} aria-describedby={`${id}-clear-help`} className={danger}>
          delete all scans
        </button>
      </Row>
    </>
  );
}

const SHORTCUTS = [
  ["/", "search the requests"],
  ["↑ ↓ or j k", "move through requests"],
  ["c", "copy the selected address"],
  ["o", "open the selected address"],
  ["g", "switch list and grid"],
  ["Esc", "close or clear"],
];

export function HelpTab() {
  const id = useId();
  const rows = [
    ["welcome", "replay the welcome", "The short intro Curious gives on your first visit.", "/?welcome=1"],
    ["tour", "replay the tour", "A few tips pointing at the parts of a report.", "/?tour=1"],
    ["contact", "contact", "Questions, bugs or a takedown request.", "/about"],
    ["privacy", "privacy", "What we keep, for how long, and what we never collect.", "/privacy"],
    ["terms", "terms", "What Sluicify may and may not be used for.", "/acceptable-use"],
  ];
  return (
    <>
      {rows.map(([key, label, help, href]) => (
        <Row key={key} id={`${id}-${key}`} label={label} help={help}>
          <a id={`${id}-${key}`} href={href} aria-describedby={`${id}-${key}-help`} className={btn}>
            {label}
          </a>
        </Row>
      ))}
      <h2 className={`${chipLabel} mt-6`}>keyboard shortcuts</h2>
      <p className="mt-2 text-sm text-zinc-400">On a report. Turn them off in experience.</p>
      <dl className="mt-3 grid gap-2 sm:grid-cols-2">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="flex items-center gap-3 rounded-lg border border-edge bg-panel px-3 py-2">
            <dt className="shrink-0">
              <kbd className="inline-flex h-7 min-w-7 items-center justify-center rounded-md border border-zinc-600 bg-bar px-2 font-mono text-xs text-zinc-100">
                {keys}
              </kbd>
            </dt>
            <dd className="text-sm text-zinc-300">{what}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
