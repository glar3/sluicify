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

const button = "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-strong bg-surface px-3 text-xs font-medium text-ink transition-colors duration-150 hover:bg-raised disabled:pointer-events-none disabled:opacity-45";
const danger = "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-danger/50 bg-surface px-3 text-xs font-medium text-danger transition-colors duration-150 hover:bg-danger/10 disabled:pointer-events-none disabled:opacity-45";

export function AccountShell({ path, me }) {
  const { title, Body } = ACCOUNT_PAGES[path];
  const [signIn, setSignIn] = useState(false);
  return (
    <div className="flex-1 px-4 sm:px-8 py-8 sm:py-10 max-w-4xl w-full mx-auto">
      <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-ink">{title}</h1>
      {me === undefined ? (
        <Spinner />
      ) : !me.user ? (
        <div className="mt-6 text-sm text-ink">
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
    <div className="py-10 grid place-items-center text-muted">
      <Loader2 className="motion-safe:animate-spin" aria-label="Loading" />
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
      <p role="alert" className="text-sm text-danger">
        {state.error}
      </p>
    );
  if (!state.items.length) return <p className="text-sm text-muted">{empty}</p>;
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

  return (
    <>
      <ListState state={state} empty="Nothing saved yet.">
        <ul className="space-y-3">
          {state.items?.map((s) => {
            const fresh = now < s.freshUntil;
            return (
              <li key={s.id}>
                <Window title={hostOf(s.url) || s.url} right={s.grade ? `Grade ${s.grade}` : undefined} bodyClassName="p-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="font-mono text-xs text-muted truncate" title={s.url}>
                      {s.url}
                    </div>
                    <div className="mt-1 text-ink tabular-nums">
                      {plural(s.trackers, "tracker")} · {plural(s.total, "request")}{s.shares ? ` · ${s.shares} live ${s.shares === 1 ? "link" : "links"}` : ""}
                    </div>
                    <div className="mt-1 font-mono text-xs text-faint">
                      <span title={formatDate(s.capturedAt)}>Captured {timeAgo(new Date(s.capturedAt).toISOString())}</span> ·{" "}
                      <span className={fresh ? "text-success" : "text-warning"}>{fresh ? "Fresh" : "Stale"}</span> ·{" "}
                      <span title={formatDate(s.expiresAt)}>Deleted {timeLeft(s.expiresAt)}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <a href={`/?scan=${encodeURIComponent(s.id)}`} className={button}>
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

const STATUS_TONE = { active: "text-success", expired: "text-muted", revoked: "text-danger" };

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
      <ListState state={state} empty="No links yet.">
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
                  <div className="font-mono text-xs text-faint">
                    Made {timeAgo(new Date(s.createdAt).toISOString())} ·{" "}
                    {s.revokedAt
                      ? `Revoked ${formatDate(s.revokedAt)}`
                      : live
                        ? `Expires ${timeLeft(s.expiresAt)} (${formatDate(s.expiresAt)})`
                        : `Expired ${formatDate(s.expiresAt)}`}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {live && s.url && (
                      <button type="button" onClick={() => copy(s.url, s.id)} className={button}>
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
                      onClick={act(() => (window.confirm("Delete this link? Anyone opening it will see \"not found\".") ? api.deleteShare(s.id) : Promise.resolve()))}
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
