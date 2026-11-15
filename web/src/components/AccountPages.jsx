import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Loader2, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { Window } from "./Window.jsx";
import { PROVIDERS, SignInDialog, signOut } from "./AccountMenu.jsx";
import { dropLocal, formatDate, hostOf, partitionOf, plural, timeAgo, timeLeft } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";

export const ACCOUNT_PAGES = {
  "/history": { title: "My scans", Body: HistoryPage },
  "/shares": { title: "Share links", Body: SharesPage },
  "/account": { title: "Account", Body: AccountPage },
};

const button = "h-8 px-3 rounded-md border border-edge text-xs text-zinc-200 hover:bg-white/5 disabled:opacity-50";
const danger = "h-8 px-3 rounded-md border border-rose-400/40 text-xs text-rose-200 hover:bg-rose-400/10 disabled:opacity-50";

export function AccountShell({ path, me }) {
  const { title, Body } = ACCOUNT_PAGES[path];
  const [signIn, setSignIn] = useState(false);
  return (
    <div className="flex-1 px-4 sm:px-8 py-8 sm:py-10 max-w-4xl w-full mx-auto">
      <h1 className="font-display text-2xl sm:text-3xl font-semibold">{title}</h1>
      {me === undefined ? (
        <Spinner />
      ) : !me.user ? (
        <div className="mt-6 text-sm text-zinc-300">
          <p>Sign in to keep your scans and share them.</p>
          {me.signIn?.available?.length > 0 && (
            <button type="button" onClick={() => setSignIn(true)} className={`${button} mt-4`}>
              Sign in
            </button>
          )}
          <SignInDialog available={me.signIn?.available ?? []} open={signIn} onOpenChange={setSignIn} />
        </div>
      ) : (
        <div className="mt-6">
          <Body me={me} />
        </div>
      )}
    </div>
  );
}

function Spinner() {
  return (
    <div className="py-10 grid place-items-center text-zinc-500">
      <Loader2 className="animate-spin" aria-label="Loading" />
    </div>
  );
}

// Load a list, with loading and error states.
function useList(load) {
  const [state, setState] = useState({ status: "loading" });
  const reload = useCallback(() => {
    load()
      .then((items) => setState({ status: "ready", items }))
      .catch((err) => setState({ status: "error", error: err.message }));
  }, [load]);
  useEffect(reload, [reload]);
  return [state, reload];
}

function ListState({ state, empty, children }) {
  if (state.status === "loading") return <Spinner />;
  if (state.status === "error")
    return (
      <p role="alert" className="text-sm text-rose-200">
        {state.error}
      </p>
    );
  if (!state.items.length) return <p className="text-sm text-zinc-400">{empty}</p>;
  return children;
}

function HistoryPage({ me }) {
  const [state, reload] = useList(api.scans);
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState(null);

  async function remove(id) {
    if (!window.confirm("Delete this scan? Any share links to it stop working right away.")) return;
    setBusy(id);
    await api.deleteScan(id).catch(() => {});
    await dropLocal(partitionOf(me.user), id);
    setBusy(null);
    reload();
  }
  async function clearAll() {
    if (!window.confirm("Delete every saved scan? All your share links stop working right away. This can't be undone.")) return;
    setBusy("all");
    await api.clearScans().catch(() => {});
    await dropLocal(partitionOf(me.user));
    setBusy(null);
    reload();
  }

  const days = me.user.settings.historyDays;
  return (
    <>
      <p className="mb-5 text-sm text-zinc-400">
        Kept for {days} {days === 1 ? "day" : "days"} after each scan, then deleted. Opening one never rescans.
      </p>
      <ListState state={state} empty="No saved scans yet. Scan a page while signed in and it lands here.">
        <ul className="space-y-3">
          {state.items?.map((s) => {
            const fresh = now < s.freshUntil;
            return (
              <li key={s.id}>
                <Window title={hostOf(s.url) || s.url} right={s.grade ? `grade ${s.grade}` : undefined} bodyClassName="p-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="font-mono text-xs text-zinc-400 truncate" title={s.url}>
                      {s.url}
                    </div>
                    <div className="mt-1 text-zinc-300">
                      {plural(s.trackers, "tracker")} · {plural(s.total, "request")}{s.shares ? ` · ${s.shares} live ${s.shares === 1 ? "link" : "links"}` : ""}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-zinc-500">
                      <span title={formatDate(s.capturedAt)}>captured {timeAgo(new Date(s.capturedAt).toISOString())}</span> ·{" "}
                      <span className={fresh ? "text-emerald-300" : "text-amber-200"}>{fresh ? "fresh" : "stale"}</span> ·{" "}
                      <span title={formatDate(s.expiresAt)}>deleted {timeLeft(s.expiresAt)}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <a href={`/?scan=${encodeURIComponent(s.id)}`} className={`${button} inline-flex items-center`}>
                      Open
                    </a>
                    <button type="button" onClick={() => remove(s.id)} disabled={busy === s.id} className={danger} aria-label={`Delete scan of ${hostOf(s.url)}`}>
                      <Trash2 size={13} aria-hidden />
                    </button>
                  </div>
                </Window>
              </li>
            );
          })}
        </ul>
        <button type="button" onClick={clearAll} disabled={busy === "all"} className={`${danger} mt-6`}>
          Delete all saved scans
        </button>
      </ListState>
    </>
  );
}

const STATUS_TONE = { active: "text-emerald-300", expired: "text-zinc-500", revoked: "text-rose-300" };

function SharesPage() {
  const [state, reload] = useList(api.shares);
  const [now] = useState(() => Date.now());
  const { copied, copy } = useCopy();

  const act = (fn) => async () => {
    await fn().catch((err) => window.alert(err.message));
    reload();
  };

  return (
    <>
      <p className="mb-5 text-sm text-zinc-400">
        Anyone with a live link can see that scan&apos;s read-only copy. Revoking stops it immediately.
      </p>
      <ListState state={state} empty="No share links yet. Use Share on a saved scan to make one.">
        <ul className="space-y-3">
          {state.items?.map((s) => {
            const live = s.status === "active";
            const sooner = [
              [60 * 60 * 1000, "1 hour"],
              [24 * 60 * 60 * 1000, "1 day"],
            ].filter(([ms]) => now + ms < s.expiresAt);
            return (
              <li key={s.id}>
                <Window title={hostOf(s.scanUrl) || "scan"} right={<span className={STATUS_TONE[s.status]}>{s.status}</span>} bodyClassName="p-4 space-y-3">
                  <div className="font-mono text-[11px] text-zinc-500">
                    made {timeAgo(new Date(s.createdAt).toISOString())} ·{" "}
                    {s.revokedAt
                      ? `revoked ${formatDate(s.revokedAt)}`
                      : live
                        ? `expires ${timeLeft(s.expiresAt)} (${formatDate(s.expiresAt)})`
                        : `expired ${formatDate(s.expiresAt)}`}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {live && s.url && (
                      <button type="button" onClick={() => copy(s.url, s.id)} className={`${button} inline-flex items-center gap-1.5`}>
                        {copied === s.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                        {copied === s.id ? "Copied" : "Copy link"}
                      </button>
                    )}
                    {live &&
                      sooner.map(([ms, label]) => (
                        <button key={ms} type="button" onClick={act(() => api.shortenShare(s.id, Date.now() + ms))} className={button}>
                          End in {label}
                        </button>
                      ))}
                    {live && (
                      <button type="button" onClick={act(() => api.revokeShare(s.id))} className={danger}>
                        Revoke now
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={act(() => (window.confirm("Delete this link? Anyone opening it will see “not found”.") ? api.deleteShare(s.id) : Promise.resolve()))}
                      className={danger}
                      aria-label="Delete link"
                    >
                      <Trash2 size={13} aria-hidden />
                    </button>
                  </div>
                </Window>
              </li>
            );
          })}
        </ul>
      </ListState>
    </>
  );
}

const SETTING_FIELDS = [
  ["freshSeconds", "Reuse a scan this recent instead of scanning again", "minutes", 60],
  ["historyDays", "Keep saved scans for", "days", 1],
  ["shareHours", "New share links last", "hours", 1],
];
const LINK_NOTICES = {
  ok: "Linked.",
  taken: "That account is already linked to a different Sluicify account, so it can't be added here.",
  failed: "Linking didn't complete. Try again.",
};

function AccountPage({ me }) {
  const bounds = me.settingsBounds;
  const [values, setValues] = useState(() =>
    Object.fromEntries(SETTING_FIELDS.map(([k, , , per]) => [k, me.user.settings[k] / per])),
  );
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState("");
  const notice = LINK_NOTICES[new URLSearchParams(window.location.search).get("link")];
  const linked = new Set(me.user.identities.map((i) => i.provider));

  async function save(e) {
    e.preventDefault();
    setError(null);
    const patch = Object.fromEntries(SETTING_FIELDS.map(([k, , , per]) => [k, Math.round(Number(values[k]) * per)]));
    const shorter = patch.historyDays < me.user.settings.historyDays;
    if (shorter && !window.confirm(`Saved scans older than ${patch.historyDays} days, and their share links, will be deleted now. Continue?`)) return;
    try {
      await api.updateSettings(patch);
      setSaved(Date.now());
    } catch (err) {
      setError(err.message);
    }
  }

  async function unlink(provider) {
    await api.unlink(provider).then(() => window.location.reload(), (err) => setError(err.message));
  }

  async function remove() {
    await api.deleteAccount();
    await dropLocal(partitionOf(me.user));
    window.location.assign("/");
  }

  const section = "rounded-xl border border-edge bg-win p-5 space-y-3";
  return (
    <div className="space-y-6 text-sm text-zinc-300">
      {notice && (
        <p role="status" className="text-zinc-100">
          {notice}
        </p>
      )}

      <section className={section} aria-labelledby="signins">
        <h2 id="signins" className="font-display text-base text-zinc-100">
          Ways to sign in
        </h2>
        <ul className="space-y-2">
          {me.user.identities.map((i) => (
            <li key={i.provider} className="flex flex-wrap items-center gap-3">
              <span className="w-16 text-zinc-100">{PROVIDERS[i.provider]}</span>
              <span className="font-mono text-xs text-zinc-400 truncate">{i.label}</span>
              <button type="button" onClick={() => unlink(i.provider)} disabled={linked.size < 2} title={linked.size < 2 ? "Your only way to sign in" : undefined} className={`${button} ml-auto`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        {me.signIn.available
          .filter((p) => !linked.has(p))
          .map((p) => (
            <a key={p} href={`/auth/${p}/start?purpose=link`} className={`${button} inline-flex items-center`}>
              Add {PROVIDERS[p]}
            </a>
          ))}
        <p className="text-xs text-zinc-500">Without an account there&apos;s no way to recover scans or links, so keep at least one sign-in working.</p>
      </section>

      <form onSubmit={save} className={section} aria-labelledby="keep">
        <h2 id="keep" className="font-display text-base text-zinc-100">
          How long things last
        </h2>
        {SETTING_FIELDS.map(([k, label, unit, per]) => (
          <label key={k} className="flex flex-wrap items-center gap-3">
            <span className="flex-1 min-w-[12rem]">{label}</span>
            <input
              type="number"
              inputMode="numeric"
              min={bounds[k].min / per}
              max={bounds[k].max / per}
              step={1}
              required
              value={values[k]}
              onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
              className="w-24 h-9 px-2 rounded-md border border-edge bg-desk font-mono text-zinc-100"
            />
            <span className="w-28 text-xs text-zinc-500">
              {unit} ({bounds[k].min / per}–{bounds[k].max / per})
            </span>
          </label>
        ))}
        <p className="text-xs text-zinc-500">
          Shorter limits apply to scans and links you already have, right away. Longer ones only apply to new scans and links.
        </p>
        {error && (
          <p role="alert" className="text-rose-200">
            {error}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button type="submit" className={button}>
            Save
          </button>
          {saved && (
            <span role="status" className="text-xs text-emerald-300">
              Saved
            </span>
          )}
        </div>
      </form>

      <section className={section} aria-labelledby="data">
        <h2 id="data" className="font-display text-base text-zinc-100">
          Your data
        </h2>
        <p>
          Signed in on {me.user.sessions} {me.user.sessions === 1 ? "browser" : "browsers"}.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/me/export" className={`${button} inline-flex items-center`}>
            Download my data (JSON)
          </a>
          <button type="button" onClick={() => api.logoutAll().then(() => signOut(me.user))} className={button}>
            Sign out everywhere
          </button>
        </div>
      </section>

      <section className={`${section} border-rose-400/30`} aria-labelledby="delete">
        <h2 id="delete" className="font-display text-base text-rose-100">
          Delete account
        </h2>
        <p>
          Deletes your sign-ins, sessions, saved scans and share links right away. Backups on the server keep a copy for up
          to 8 days. Copies other people already made of shared scans can&apos;t be taken back.
        </p>
        <label className="flex flex-wrap items-center gap-3">
          <span>
            Type <strong className="font-mono text-zinc-100">delete</strong> to confirm
          </span>
          <input value={confirm} onChange={(e) => setConfirm(e.target.value)} className="w-28 h-9 px-2 rounded-md border border-edge bg-desk font-mono text-zinc-100" />
        </label>
        <button type="button" onClick={remove} disabled={confirm !== "delete"} className={danger}>
          Delete my account
        </button>
      </section>

      <p className="text-xs text-zinc-500">Member since {formatDate(me.user.createdAt)}.</p>
    </div>
  );
}
