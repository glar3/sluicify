import { useId, useState } from "react";
import { api } from "../../api.js";
import { PROVIDERS, signOut } from "../AccountMenu.jsx";
import { dropLocal, formatDate, partitionOf, plural } from "../../lib.js";
import { Choice, NumberRow, Row, Toggle, btn, danger, field, heading, link, primary } from "./ui.jsx";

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
        <Row id={id} label="display name">
          <input
            id={id}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            autoComplete="nickname"
            placeholder="your name"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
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
  const [prefs, change] = usePrefs(me, save);
  const id = useId();
  return (
    <>
      <Row id={id} label="tutorial">
        <a id={id} href="/?tour=1" className={primary}>
          replay the tour
        </a>
        <a href="/?welcome=1" className={btn}>
          replay the welcome
        </a>
      </Row>
      {/* Volume and speed live in the tour's speaking bar. */}
      <Toggle label="narrator voice" checked={prefs.narrator} onChange={(v) => change("narrator", v)} />
      <Choice
        label="reduce motion"
        value={prefs.reduceMotion}
        options={[
          ["system", "follow device"],
          ["on", "on"],
          ["off", "off"],
        ]}
        onChange={(v) => change("reduceMotion", v)}
      />
      <Choice
        label="density"
        value={prefs.density}
        options={[
          ["comfortable", "comfortable"],
          ["compact", "compact"],
        ]}
        onChange={(v) => change("density", v)}
      />
      <Choice
        label="after a scan, open"
        value={prefs.defaultTab}
        options={["verdict", "requests", "media", "cookies"].map((t) => [t, t])}
        onChange={(v) => change("defaultTab", v)}
      />
      <Choice
        label="requests view"
        value={prefs.requestsView}
        options={[
          ["list", "list"],
          ["grid", "grid"],
        ]}
        onChange={(v) => change("requestsView", v)}
      />
      <Toggle label="keyboard shortcuts" checked={prefs.shortcuts} onChange={(v) => change("shortcuts", v)} />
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
        label="reuse a scan for"
        value={fresh}
        onChange={setFresh}
        min={b.freshSeconds.min / 60}
        max={b.freshSeconds.max / 60}
        unit="min"
      />
      <NumberRow
        label="keep scans for"
        value={days}
        onChange={setDays}
        min={b.historyDays.min}
        max={b.historyDays.max}
        unit="days"
      />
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
          checked={prefs.shareScreenshot}
          onChange={(v) => change("shareScreenshot", v)}
        />
        <Toggle
          label="show my name"
          help={
            named ? null : (
              <>
                Set a name in{" "}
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
      <h2 className={heading}>Sign-ins</h2>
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
          Your only sign-in. Add another to remove it.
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

      <h2 className={`${heading} mt-8`}>Sessions</h2>
      <div className="mt-3">
        <Row id={`${onlyId}-out`} label={`signed in on ${plural(u.sessions, "browser")}`}>
          <button id={`${onlyId}-out`} type="button" onClick={signOutEverywhere} className={btn}>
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
      <Row id={`${id}-dl`} label="everything we hold, as JSON">
        <a id={`${id}-dl`} href="/api/me/export" download className={primary}>
          download my data
        </a>
      </Row>
      <Row id={`${id}-list`} label="saved scans">
        <a id={`${id}-list`} href="/history" className={btn}>
          open my scans
        </a>
      </Row>
      <Row id={`${id}-clear`} label="clear all scans">
        <button id={`${id}-clear`} type="button" onClick={clearAll} className={danger}>
          delete all scans
        </button>
      </Row>
    </>
  );
}
