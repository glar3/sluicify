import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button, Input } from "glisse";
import { api, reauthUrl } from "../../api.js";
import { PROVIDERS, signOut } from "../AccountMenu.jsx";
import { dropLocal, formatDate, partitionOf, plural } from "../../lib.js";
import { useTheme } from "../../hooks/useTheme.js";
import { useExport } from "./useExport.js";
import { canSave, nameProblem, sharingPatch, wholeNumberProblem } from "./logic.js";
import { Choice, Feedback, PresetNumber, Row, SaveRow, Section, SwitchControl, Toggle, btn, danger, link, quiet, useConfirm } from "./ui.jsx";

// Each tab gets { me, save }. save(fn, { done, reload, header }) runs fn, refetches `me` on
// success and returns the error (or null). It reports in the panel heading's live region unless
// `header: false`, which forms use to show their own message beside the Save button.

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

// ---------------------------------------------------------------- Profile

const squash = (s) => s.normalize("NFKC").replace(/\s+/g, " ").trim();

export function ProfileTab({ me, save }) {
  const u = me.user;
  const id = useId();
  const [name, setName] = useState(u.displayName ?? "");
  const [base, setBase] = useState(u.displayName ?? ""); // what is saved, as the server stores it
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  const clean = squash(name);
  const dirty = clean !== base;
  const problem = !dirty ? null : clean === "" ? "Enter a name, or use Remove name." : nameProblem(clean);
  const ready = canSave({ dirty, problems: [problem, clean === ""], saving });

  async function submit(value) {
    setSaving(true);
    setStatus({ tone: "busy", text: "Saving…" });
    const err = await save(() => api.updateProfile(value), { header: false });
    setSaving(false);
    if (err) return setStatus({ tone: "error", text: `Not saved: ${err.message}` }); // the edit stays as typed
    setBase(value ?? "");
    if (value === null) setName("");
    setStatus({ tone: "ok", text: value === null ? "Name removed." : "Name saved." });
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) submit(clean);
        }}
        noValidate
      >
        <label htmlFor={id} className="text-sm font-medium text-ink">
          Display name
        </label>
        <p id={`${id}-help`} className="mt-1 text-sm text-muted">
          2 to 40 characters: letters, numbers, spaces and . &apos; _ -
        </p>
        <Input
          id={id}
          value={name}
          onValueChange={(v) => {
            setName(v);
            setStatus(null);
          }}
          maxLength={40}
          autoComplete="nickname"
          placeholder="Your name"
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-help${problem ? ` ${id}-err` : ""}`}
          className="mt-3"
          style={{ width: "100%", maxWidth: "32rem" }}
        />
        {problem && (
          <p id={`${id}-err`} role="alert" className="mt-2 text-sm text-danger">
            {problem}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="filled" type="submit" disabled={!ready}>
            {saving && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden />}
            {saving ? "Saving" : "Save name"}
          </Button>
          {base && (
            <button type="button" onClick={() => submit(null)} disabled={saving} className={quiet}>
              Remove name
            </button>
          )}
          <Feedback tone={status?.tone}>{status?.text}</Feedback>
        </div>
      </form>
      <p className="mt-10 border-t border-border pt-4 text-xs text-muted">
        Member since <span className="tabular-nums">{new Date(u.createdAt).toLocaleDateString(undefined, { dateStyle: "long" })}</span>
      </p>
    </>
  );
}

// ---------------------------------------------------------------- Experience

export function ExperienceTab({ me, save }) {
  const [prefs, change] = usePrefs(me, save);
  const { pref: themePref, setTheme } = useTheme();
  const tour = useId();
  const welcome = useId();
  return (
    <>
      <Section title="Appearance">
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
        <Choice
          label="Density"
          value={prefs.density}
          options={[
            ["comfortable", "comfortable"],
            ["compact", "compact"],
          ]}
          onChange={(v) => change("density", v)}
        />
      </Section>

      <Section title="Accessibility">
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
        <Toggle label="Keyboard shortcuts" checked={prefs.shortcuts} onChange={(v) => change("shortcuts", v)} />
      </Section>

      <Section title="Scan preferences">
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
      </Section>

      <Section title="Tutorials">
        <Row id={tour} label="Replay the tour" help="A guided look at a sample scan.">
          <a id={tour} href="/?tour=1" className={btn}>
            Replay the tour
          </a>
        </Row>
        <Row id={welcome} label="Replay the welcome" help="The questions you saw when you first signed in.">
          <a id={welcome} href="/?welcome=1" className={btn}>
            Replay the welcome
          </a>
        </Row>
      </Section>
    </>
  );
}

// ---------------------------------------------------------------- Scans

const FRESH_PRESETS = [
  [15, "15 min"],
  [60, "1 hour"],
  [360, "6 hours"],
];
const KEEP_PRESETS = [
  [7, "7 days"],
  [30, "30 days"],
  [90, "90 days"],
];

export function ScansTab({ me, save }) {
  const b = me.settingsBounds;
  const s = me.user.settings;
  const [base, setBase] = useState({ fresh: String(Math.round(s.freshSeconds / 60)), days: String(s.historyDays) });
  const [fresh, setFresh] = useState(base.fresh);
  const [days, setDays] = useState(base.days);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);
  const [ask, dialog] = useConfirm();

  const freshProblem = wholeNumberProblem(fresh, b.freshSeconds.min / 60, b.freshSeconds.max / 60, "the number of minutes");
  const daysProblem = wholeNumberProblem(days, b.historyDays.min, b.historyDays.max, "the number of days");
  const dirty = fresh !== base.fresh || days !== base.days;
  const ready = canSave({ dirty, problems: [freshProblem, daysProblem], saving });

  async function submit(e) {
    e.preventDefault();
    if (!ready) return;
    // Only send what changed: minutes round, so an untouched field could drift.
    const patch = {};
    if (fresh !== base.fresh) patch.freshSeconds = Number(fresh) * 60;
    if (days !== base.days) patch.historyDays = Number(days);
    if (
      patch.historyDays < s.historyDays &&
      !(await ask({
        title: "Delete older scans?",
        body: `Saved scans older than ${plural(patch.historyDays, "day")}, and their share links, will be deleted now.`,
        confirm: "Save and delete",
        destructive: true,
      }))
    )
      return;
    setSaving(true);
    setStatus({ tone: "busy", text: "Saving…" });
    const err = await save(() => api.updateSettings(patch), { header: false });
    setSaving(false);
    if (err) return setStatus({ tone: "error", text: `Not saved: ${err.message}` }); // edits stay
    setBase({ fresh, days });
    setStatus({ tone: "ok", text: "Saved" });
  }

  return (
    <form onSubmit={submit} noValidate>
      <PresetNumber
        label="Reuse saved results"
        help="Scan the same address again within this window and you get the saved result without another scan. 0 turns this off, so every scan runs fresh."
        value={fresh}
        onChange={(v) => {
          setFresh(v);
          setStatus(null);
        }}
        presets={FRESH_PRESETS}
        unit="minutes"
        min={b.freshSeconds.min / 60}
        max={b.freshSeconds.max / 60}
        problem={freshProblem}
      />
      <PresetNumber
        label="Keep saved scans"
        help="Older scans are deleted, and their share links stop working. Lowering this deletes the older ones straight away."
        value={days}
        onChange={(v) => {
          setDays(v);
          setStatus(null);
        }}
        presets={KEEP_PRESETS}
        unit="days"
        min={b.historyDays.min}
        max={b.historyDays.max}
        problem={daysProblem}
      />
      <SaveRow canSave={ready} saving={saving} status={status} />
      {dialog}
    </form>
  );
}

// ---------------------------------------------------------------- Sharing

const SHARE_PRESETS = [
  [24, "1 day"],
  [168, "7 days"],
  [720, "30 days"],
];

export function SharingTab({ me, save }) {
  const b = me.settingsBounds.shareHours;
  const named = Boolean(me.user.displayName);
  const stored = {
    hours: String(me.user.settings.shareHours),
    screenshot: me.user.prefs.shareScreenshot,
    showName: named && me.user.prefs.shareShowName,
  };
  const [base, setBase] = useState(stored);
  const [draft, setDraft] = useState(stored);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);
  const shotId = useId();
  const nameId = useId();

  const set = (patch) => {
    setDraft((d) => ({ ...d, ...patch }));
    setStatus(null);
  };
  const problem = wholeNumberProblem(draft.hours, b.min, b.max, "the number of hours");
  const { settings, prefs } = sharingPatch(base, draft);
  const dirty = Object.keys(settings).length + Object.keys(prefs).length > 0;
  const ready = canSave({ dirty, problems: [problem], saving });

  async function submit(e) {
    e.preventDefault();
    if (!ready) return;
    setSaving(true);
    setStatus({ tone: "busy", text: "Saving…" });
    // One explicit save for all three defaults: expiry first, then the two choices.
    const err = await save(
      async () => {
        if (Object.keys(settings).length) await api.updateSettings(settings);
        if (Object.keys(prefs).length) await api.updatePrefs(prefs);
      },
      { header: false },
    );
    setSaving(false);
    if (err) return setStatus({ tone: "error", text: `Not saved: ${err.message}` }); // edits stay
    setBase(draft);
    setStatus({ tone: "ok", text: "Saved" });
  }

  return (
    <>
      <form onSubmit={submit} noValidate>
        <Section
          title="Defaults for new links"
          help="Where each new link starts. You can change any of these for a single link when you create it. Changing them never affects links you have already made."
        >
          <PresetNumber
            label="New links last"
            value={draft.hours}
            onChange={(v) => set({ hours: v })}
            presets={SHARE_PRESETS}
            unit="hours"
            min={b.min}
            max={b.max}
            problem={problem}
          />
          <Row id={shotId} label="Include the screenshot" help="Recipients see a picture of the page as it looked when scanned.">
            <SwitchControl id={shotId} checked={draft.screenshot} onChange={(v) => set({ screenshot: v })} describedBy={`${shotId}-help`} />
          </Row>
          <Row
            id={nameId}
            label="Show my name"
            help={
              named ? (
                `Recipients see “shared by ${me.user.displayName}”.`
              ) : (
                <>
                  Set a display name in{" "}
                  <a href="/settings/profile" className={link}>
                    Profile
                  </a>{" "}
                  first.
                </>
              )
            }
          >
            <SwitchControl id={nameId} checked={draft.showName && named} disabled={!named} onChange={(v) => set({ showName: v })} describedBy={`${nameId}-help`} />
          </Row>
          <SaveRow canSave={ready} saving={saving} status={status} />
        </Section>
      </form>

      <div className="mt-8">
        <Section title="Manage live links" help="See, shorten or turn off the links you have already made.">
          <a href="/shares" className={btn}>
            Your live links
          </a>
        </Section>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Sign-in

const LINK_NOTICES = {
  ok: "Linked.",
  taken: "That account is already linked to a different Sluicify account, so it can't be added here.",
  failed: "Linking didn't complete. Try again.",
  recent: "For safety, sign in again first, then add the new sign-in method.",
};

export function SecurityTab({ me, save }) {
  const u = me.user;
  const onlyId = useId();
  const outId = useId();
  const linkResult = new URLSearchParams(window.location.search).get("link");
  const [notice] = useState(() => LINK_NOTICES[linkResult]);
  // Removing or adding a sign-in method needs a sign-in from the last 10 minutes.
  const [needReauth, setNeedReauth] = useState(linkResult === "recent");
  const [ask, dialog] = useConfirm();
  const linked = new Set(u.identities.map((i) => i.provider));
  const last = u.identities.length < 2;
  const addable = me.signIn.available.filter((p) => !linked.has(p));

  async function remove(provider) {
    const name = PROVIDERS[provider] ?? provider;
    if (!(await ask({ title: `Remove ${name}?`, body: "You will no longer be able to sign in with it. You can add it again later.", confirm: `Remove ${name}` }))) return;
    const err = await save(() => api.unlink(provider), { done: "Sign-in removed" });
    if (err?.status === 403 && err.data?.reauth) setNeedReauth(true);
  }
  async function signOutEverywhere() {
    const n = u.sessions;
    const ok = await ask({
      title: "Sign out everywhere?",
      body: `This ends ${plural(n, "session")}, including this browser, so you will be signed out here too and need to sign in again.`,
      confirm: "Sign out everywhere",
      destructive: true,
    });
    if (!ok) return;
    if (!(await save(() => api.logoutAll(), { done: "Signing out", reload: false }))) signOut(u);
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

      <Section title="Connected accounts">
        <ul>
          {u.identities.map((i) => {
            const name = PROVIDERS[i.provider] ?? i.provider;
            return (
              <li key={i.provider} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-3 first:border-t-0 first:pt-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-ink">
                    <span className="font-medium">{name}</span>
                    {i.label && <span className="text-muted"> · {i.label}</span>}
                  </div>
                  {i.linkedAt && <div className="mt-0.5 text-xs text-muted">Linked {formatDate(i.linkedAt)}</div>}
                </div>
                <Button type="button" onClick={() => remove(i.provider)} disabled={last} aria-describedby={last ? onlyId : undefined} aria-label={`Remove ${name}`}>
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
        {last && (
          <p id={onlyId} className="mt-1 text-sm text-muted">
            {addable.length
              ? "This is your only sign-in method, so it can't be removed. Add another one first."
              : "This is your only sign-in method, so it can't be removed."}
          </p>
        )}
        {addable.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {addable.map((p) => (
              <a key={p} href={`/auth/${p}/start?purpose=link`} className={btn}>
                Add {PROVIDERS[p] ?? p}
              </a>
            ))}
          </div>
        )}
      </Section>

      <div className="mt-8">
        <Section title="Active sessions">
          <Row id={outId} label={`Signed in on ${plural(u.sessions, "browser")}`} help="Signing out everywhere ends every session, including this one, so you will be signed out here as well.">
            <Button id={outId} type="button" onClick={signOutEverywhere}>
              Sign out everywhere
            </Button>
          </Row>
        </Section>
      </div>
      {dialog}
    </>
  );
}

// ---------------------------------------------------------------- Your data

export function DataTab({ me, save }) {
  const dl = useId();
  const list = useId();
  const del = useId();
  const [exp, download] = useExport();
  const [ask, dialog] = useConfirm();

  async function clearAll() {
    const ok = await ask({
      title: "Delete all saved scans?",
      body: "Every saved scan is deleted, and every share link stops working right away. This can't be undone.",
      confirm: "Delete all scans",
      destructive: true,
    });
    if (!ok) return;
    save(
      async () => {
        await api.clearScans();
        await dropLocal(partitionOf(me.user));
      },
      { done: "Scans deleted" },
    );
  }

  return (
    <>
      <Row id={dl} label="Export your data" help="One JSON file with your profile, sign-ins and saved scans.">
        <div className="flex flex-col gap-2 sm:items-end">
          <Button id={dl} type="button" onClick={download} disabled={exp.state === "busy"}>
            {exp.state === "busy" && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden />}
            {exp.state === "busy" ? "Preparing" : "Download my data"}
          </Button>
          <Feedback tone={exp.state === "error" ? "error" : "ok"}>{exp.state === "error" ? exp.text : exp.state === "done" ? "Download started." : ""}</Feedback>
        </div>
      </Row>
      <Row id={list} label="Saved scans" help="Open, share or remove the scans you have kept.">
        <a id={list} href="/history" className={btn}>
          Open my scans
        </a>
      </Row>
      <div className="mt-2 border-t border-border pt-6">
        <Row id={del} label="Delete saved scans" help="Deletes every saved scan. This also turns off every share link made from them.">
          <button id={del} type="button" onClick={clearAll} className={danger}>
            Delete all scans
          </button>
        </Row>
      </div>
      {dialog}
    </>
  );
}
