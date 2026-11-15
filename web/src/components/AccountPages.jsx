import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Loader2, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { Window } from "./Window.jsx";
import { SignInDialog } from "./AccountMenu.jsx";
import { dropLocal, formatDate, hostOf, partitionOf, plural, timeAgo, timeLeft } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";

export const ACCOUNT_PAGES = {
  "/history": { title: "My scans", Body: HistoryPage },
  "/shares": { title: "Share links", Body: SharesPage },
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
