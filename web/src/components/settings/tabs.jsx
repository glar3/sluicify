import { useId, useState } from "react";
import { Button, Input } from "glisse";
import { api, reauthUrl } from "../../api.js";
import { PROVIDERS, signOut } from "../AccountMenu.jsx";
import { dropLocal, formatDate, partitionOf, plural } from "../../lib.js";
import { useTheme } from "../../hooks/useTheme.js";
import { Choice, NumberRow, Row, Toggle, btn, heading, link, primary } from "./ui.jsx";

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

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(name.trim() || null);
        }}
      >
        <Row id={id} label="Display name" help="Shown on a shared report only if you choose." stack>
          <Input
            id={id}
            value={name}
            onValueChange={setName}
            maxLength={40}
            autoComplete="nickname"
            placeholder="Your name"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
            style={{ width: "14rem", maxWidth: "100%" }}
          />
          <Button variant="filled" type="submit">
            Save name
          </Button>
          {u.displayName && (
            <Button type="button" onClick={() => submit(null)}>
              Remove name
            </Button>
          )}
          {error && (
            <p id={`${id}-err`} className="w-full text-sm text-danger">
              {error}
            </p>
          )}
        </Row>
      </form>
      <p className="mt-6 text-sm text-muted">
        Member since <span className="text-ink tabular-nums">{new Date(u.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}</span>
      </p>
    </>
  );
}

export function ExperienceTab({ me, save }) {
  const [prefs, change] = usePrefs(me, save);
  const id = useId();
  const { pref: themePref, setTheme } = useTheme();
  return (
    <>
      <Choice
        label="Theme"
        help="Saved on this device only."
        value={themePref}
        options={[
          ["system", "System"],
          ["light", "Light"],
          ["dark", "Dark"],
        ]}
        onChange={setTheme}
      />
      <Row id={id} label="Tutorial">
        <a id={id} href="/?tour=1" className={primary}>
          Replay the tour
        </a>
        <a href="/?welcome=1" className={btn}>
          Replay the welcome
        </a>
      </Row>
      {/* Volume and speed live in the tour's speaking bar. */}
      <Toggle label="Narrator voice" help="Reads tour tips aloud." checked={prefs.narrator} onChange={(v) => change("narrator", v)} />
      <Choice
        label="Reduce motion"
        value={prefs.reduceMotion}
        options={[
          ["system", "Follow device"],
          ["on", "On"],
          ["off", "Off"],
        ]}
        onChange={(v) => change("reduceMotion", v)}
      />
      <Choice
        label="Density"
        value={prefs.density}
        options={[
          ["comfortable", "comfortable"],
          ["compact", "compact"],
        ]}
        onChange={(v) => change("density", v)}
      />
      <Choice
        label="After a scan, open"
        value={prefs.defaultTab}
        options={["verdict", "requests", "media", "cookies"].map((t) => [t, t])}
        onChange={(v) => change("defaultTab", v)}
      />
      <Choice
        label="Requests view"
        value={prefs.requestsView}
        options={[
          ["list", "list"],
          ["grid", "grid"],
        ]}
        onChange={(v) => change("requestsView", v)}
      />
      <Toggle label="Keyboard shortcuts" checked={prefs.shortcuts} onChange={(v) => change("shortcuts", v)} />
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
        label="Reuse a scan for"
        help="Scan the same address again within this time and you get the saved result without using a scan."
        value={fresh}
        onChange={setFresh}
        min={b.freshSeconds.min / 60}
        max={b.freshSeconds.max / 60}
        unit="min"
      />
      <NumberRow
        label="Keep scans for"
        help="Older scans and their share links are deleted."
        value={days}
        onChange={setDays}
        min={b.historyDays.min}
        max={b.historyDays.max}
        unit="days"
      />
      <Button variant="filled" className="mt-6" type="submit">
        Save
      </Button>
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
          label="New links last"
          value={hours}
          onChange={setHours}
          min={b.min}
          max={b.max}
          unit="hours"
        />
        <Button variant="filled" className="mb-6" type="submit">
          Save
        </Button>
      </form>
      <div className="border-t border-border pt-4">
        <Toggle
          label="Include the screenshot"
          checked={prefs.shareScreenshot}
          onChange={(v) => change("shareScreenshot", v)}
        />
        <Toggle
          label="Show my name"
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
        <div className="border-t border-border pt-4">
          <a href="/shares" className={btn}>
            Your live links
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
  recent: "For safety, sign in again first, then add the new sign-in method.",
};

export function SecurityTab({ me, save }) {
  const u = me.user;
  const onlyId = useId();
  const linkResult = new URLSearchParams(window.location.search).get("link");
  const [notice] = useState(() => LINK_NOTICES[linkResult]);
  // Removing or adding a sign-in method needs a sign-in from the last 10 minutes.
  const [needReauth, setNeedReauth] = useState(linkResult === "recent");
  const linked = new Set(u.identities.map((i) => i.provider));
  const last = u.identities.length < 2;

  async function remove(provider) {
    if (!window.confirm(`Remove ${PROVIDERS[provider] ?? provider}? You can add it again later.`)) return;
    const err = await save(() => api.unlink(provider), { done: "removed" });
    if (err?.status === 403 && err.data?.reauth) setNeedReauth(true);
  }
  async function signOutEverywhere() {
    if (!(await save(() => api.logoutAll(), { done: "signing out", reload: false }))) signOut(u);
  }

  return (
    <>
      {needReauth && u.identities[0] && (
        <p role="status" className="mb-4 rounded-lg border border-border bg-raised p-3 text-sm text-ink">
          For safety, sign in again before changing your sign-in methods.{" "}
          <a href={reauthUrl(u.identities[0].provider, "/settings/security")} className={link}>
            Sign in again
          </a>
        </p>
      )}
      {notice && !needReauth && (
        <p role="status" className="mb-4 rounded-lg border border-border bg-raised p-3 text-sm text-ink">
          {notice}
        </p>
      )}
      <h2 className={heading}>Sign-ins</h2>
      <ul className="mt-3">
        {u.identities.map((i) => (
          <li key={i.provider} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 border-t border-border first:border-t-0">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">{PROVIDERS[i.provider] ?? i.provider}</div>
              <div className="truncate font-mono text-xs text-muted">{i.label}</div>
              {i.linkedAt && <div className="font-mono text-xs text-faint">Linked {formatDate(i.linkedAt)}</div>}
            </div>
            <Button
              type="button"
              onClick={() => remove(i.provider)}
              disabled={last}
              aria-describedby={last ? onlyId : undefined}
              aria-label={`remove ${PROVIDERS[i.provider] ?? i.provider}`}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {last && (
        <p id={onlyId} className="text-sm text-muted">
          Your only sign-in. Add another to remove it.
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {me.signIn.available
          .filter((p) => !linked.has(p))
          .map((p) => (
            <a key={p} href={`/auth/${p}/start?purpose=link`} className={btn}>
              Add {PROVIDERS[p] ?? p}
            </a>
          ))}
      </div>

      <h2 className={`${heading} mt-8`}>Sessions</h2>
      <div className="mt-3">
        <Row id={`${onlyId}-out`} label={`Signed in on ${plural(u.sessions, "browser")}`} help="Signing out everywhere ends every session, including this one.">
          <Button id={`${onlyId}-out`} type="button" onClick={signOutEverywhere}>
            Sign out everywhere
          </Button>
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
      <Row id={`${id}-dl`} label="Export" help="Profile, sign-ins and saved scans, as one JSON file.">
        <a id={`${id}-dl`} href="/api/me/export" download className={primary}>
          Download my data
        </a>
      </Row>
      <Row id={`${id}-list`} label="Saved scans" help="Deleting them all also stops every share link.">
        <a id={`${id}-list`} href="/history" className={btn}>
          Open my scans
        </a>
        <Button destructive type="button" onClick={clearAll}>
          Delete all scans
        </Button>
      </Row>
    </>
  );
}
