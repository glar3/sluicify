import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Loader2, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { MiniFace } from "./Window.jsx";
import { GradeTile } from "./GradeSticker.jsx";
import { SignInDialog } from "./AccountMenu.jsx";
import { dropLocal, formatDate, hostOf, partitionOf, plural, timeAgo, timeLeft } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";

export const ACCOUNT_PAGES = {
  "/history": { title: "My scans", Body: HistoryPage },
  "/shares": { title: "Share links", Body: SharesPage },
};

const button = "inline-flex h-11 sm:h-8 items-center justify-center gap-1.5 rounded-md border border-strong bg-surface px-3 text-xs font-medium text-ink transition-colors duration-150 hover:bg-raised disabled:pointer-events-none disabled:opacity-45";
const danger = "inline-flex h-11 sm:h-8 items-center justify-center gap-1.5 rounded-md border border-danger/50 bg-surface px-3 text-xs font-medium text-danger transition-colors duration-150 hover:bg-danger/10 disabled:pointer-events-none disabled:opacity-45";

export function AccountShell({ path, me }) {
  const { title, Body } = ACCOUNT_PAGES[path];
  const [signIn, setSignIn] = useState(false);
  return (
    <div className="flex-1 px-4 sm:px-8 py-6 sm:py-12 max-w-[960px] w-full mx-auto">
      <h1 className="font-display text-xl sm:text-[28px] font-semibold tracking-tight text-ink">{title}</h1>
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

// One small Curious, one sentence, one action.
function Notice({ children, action }) {
  return (
    <div className="win mx-auto flex max-w-md flex-col items-center gap-4 p-6 text-center">
      <MiniFace className="size-6 text-accent" />
      <p className="text-[15px] text-ink">{children}</p>
      {action}
    </div>
  );
}

function ListState({ state, reload, empty, emptyAction, children }) {
  if (state.status === "loading") return <Spinner />;
  if (state.status === "error")
    return (
      <Notice
        action={
          <button type="button" onClick={reload} className={button}>
            Try again
          </button>
        }
      >
        <span role="alert">{state.error}</span>
      </Notice>
    );
  if (!state.items.length) return <Notice action={emptyAction}>{empty}</Notice>;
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
      <ListState
        state={state}
        reload={reload}
        empty="Nothing saved yet."
        emptyAction={
          <a href="/" className={button}>
            Scan a page
          </a>
        }
      >
        <div className="win">
          <ul className="divide-y divide-border/60">
            {state.items?.map((s) => {
              const fresh = now < s.freshUntil;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <GradeTile grade={s.grade} size="size-8 text-sm font-medium" />
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="truncate font-mono text-[13px] font-medium text-ink" title={s.url}>
                      {s.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}
                    </div>
                    <div className="font-mono text-xs text-muted tabular-nums">
                      {plural(s.trackers, "tracker")} · {plural(s.total, "request")}
                      {s.shares ? ` · ${s.shares} live ${s.shares === 1 ? "link" : "links"}` : ""}
                    </div>
                    <div className="text-xs text-faint">
                      <span title={formatDate(s.capturedAt)}>{timeAgo(new Date(s.capturedAt).toISOString())}</span> ·{" "}
                      <span className={fresh ? "text-success" : "text-warning"}>{fresh ? "fresh" : "stale"}</span> ·{" "}
                      <span title={formatDate(s.expiresAt)}>deleted {timeLeft(s.expiresAt)}</span>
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
                </li>
              );
            })}
          </ul>
        </div>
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
      <ListState
        state={state}
        reload={reload}
        empty="No links yet."
        emptyAction={
          <a href="/history" className={button}>
            My scans
          </a>
        }
      >
        <div className="win">
          <ul className="divide-y divide-border/60">
            {state.items?.map((s) => {
              const live = s.status === "active";
              const sooner = [
                [60 * 60 * 1000, "1 hour"],
                [24 * 60 * 60 * 1000, "1 day"],
              ].filter(([ms]) => now + ms < s.expiresAt);
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="flex items-baseline gap-3">
                      <span className="truncate font-mono text-[13px] font-medium text-ink" title={s.scanUrl}>
                        {s.scanUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") || "scan"}
                      </span>
                      <span className={`shrink-0 text-xs ${STATUS_TONE[s.status]}`}>{s.status}</span>
                    </div>
                    <div className="text-xs text-faint" title={formatDate(s.revokedAt ?? s.expiresAt)}>
                      Made {timeAgo(new Date(s.createdAt).toISOString())} ·{" "}
                      {s.revokedAt
                        ? `revoked ${timeAgo(new Date(s.revokedAt).toISOString())}`
                        : live
                          ? `expires ${timeLeft(s.expiresAt)}`
                          : `expired ${timeAgo(new Date(s.expiresAt).toISOString())}`}
                    </div>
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
                </li>
              );
            })}
          </ul>
        </div>
      </ListState>
    </>
  );
}
