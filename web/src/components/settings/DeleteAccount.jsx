import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, reauthUrl } from "../../api.js";
import { PROVIDERS, signOut } from "../AccountMenu.jsx";
import { dropLocal, partitionOf } from "../../lib.js";
import { Spinner, btn, chipLabel, danger, field, primary } from "./ui.jsx";

// Honest deletion (plan section 7): what will happen, with real alternatives
// beside an equal "continue"; confirm it's you; done. No timers, no guilt,
// nothing pre-ticked.

// Survives the sign-in-again round trip, which can only return to /settings/delete.
const RESUME = "sluicify:delete-step";
const readResume = () => {
  try {
    return sessionStorage.getItem(RESUME) === "confirm";
  } catch {
    return false;
  }
};

export function DeleteAccount({ me, save }) {
  const [preview, setPreview] = useState(null);
  const [step, setStep] = useState(() => (readResume() ? 2 : 1));
  const [recoverable, setRecoverable] = useState(null);
  const heading = useRef(null);

  const load = useCallback(() => {
    api.deletePreview().then(setPreview, (err) => setPreview({ error: err.message }));
  }, []);
  useEffect(() => {
    load();
    try {
      sessionStorage.removeItem(RESUME);
    } catch {
      // ignore
    }
  }, [load]);

  // Move focus to the new screen's heading so keyboard and reader users follow.
  function go(next) {
    setStep(next);
    requestAnimationFrame(() => heading.current?.focus());
  }

  if (!preview) return <Spinner />;
  if (preview.error)
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-rose-200">
          {preview.error}
        </p>
        <button
          type="button"
          onClick={() => {
            setPreview(null);
            load();
          }}
          className={btn}
        >
          try again
        </button>
      </div>
    );

  const h2 = "font-display text-xl font-semibold text-zinc-100 rounded-sm focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200";
  if (step === 3) return <Done recoverable={recoverable} days={preview.recoveryDays} heading={heading} h2={h2} />;
  if (step === 2)
    return (
      <Confirm
        me={me}
        preview={preview}
        heading={heading}
        h2={h2}
        onBack={() => go(1)}
        onDone={(r) => {
          setRecoverable(r);
          go(3);
        }}
      />
    );
  return <WhatHappens me={me} preview={preview} save={save} reload={load} heading={heading} h2={h2} onContinue={() => go(2)} />;
}

function WhatHappens({ me, preview, save, reload, heading, h2, onContinue }) {
  const tiles = [
    [preview.scans, preview.scans === 1 ? "saved scan" : "saved scans", "deleted"],
    [preview.liveShares, preview.liveShares === 1 ? "live share link" : "live share links", "stop working immediately"],
    [preview.signIns, preview.signIns === 1 ? "sign-in method" : "sign-in methods", "removed"],
    [preview.sessions, preview.sessions === 1 ? "browser signed in" : "browsers signed in", "signed out"],
  ];

  async function clearScans() {
    if (!window.confirm("Delete every saved scan and keep the account? All your share links stop working right away. This can't be undone.")) return;
    const err = await save(
      async () => {
        await api.clearScans();
        await dropLocal(partitionOf(me.user));
      },
      { done: "scans deleted" },
    );
    if (!err) reload();
  }
  async function signOutEverywhere() {
    if (!(await save(() => api.logoutAll(), { done: "signing out", reload: false }))) signOut(me.user);
  }

  // Four alternatives and "continue" share one style: same size, same contrast.
  const choice = `${btn} w-full`;
  return (
    <div className="space-y-8">
      <section aria-labelledby="del-what">
        <h2 id="del-what" ref={heading} tabIndex={-1} className={h2}>
          What deleting removes
        </h2>
        <ul className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map(([n, what, effect]) => (
            <li key={what} className="rounded-lg border border-edge bg-panel p-3">
              <div className="font-display text-2xl font-semibold text-zinc-100">{n}</div>
              <div className="text-sm text-zinc-300">{what}</div>
              <div className="mt-1 font-mono text-[11px] text-zinc-500">{effect}</div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="del-stays" className="rounded-lg bg-amber-100 p-4 text-zinc-900 lg:-rotate-[0.5deg]">
        <h3 id="del-stays" className="font-mono text-[11px] uppercase tracking-[0.08em] text-zinc-600">
          what doesn&apos;t go
        </h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>Backups keep a copy for up to 8 days, then it&apos;s gone.</li>
          <li>Copies people already made from your share links.</li>
          <li>Operational logs, which are capped and never hold scan content.</li>
        </ul>
      </section>

      <section aria-labelledby="del-instead">
        <h3 id="del-instead" className={chipLabel}>
          or, instead
        </h3>
        <p className="mt-2 text-sm text-zinc-400">Each of these happens right away and keeps the account.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <a href="/api/me/export" download className={choice}>
            download my data
          </a>
          <button type="button" onClick={clearScans} className={choice}>
            delete only my scans
          </button>
          <a href="/settings/scans" className={choice}>
            shorten how long things are kept
          </a>
          <button type="button" onClick={signOutEverywhere} className={choice}>
            sign out everywhere
          </button>
        </div>
      </section>

      <div className="border-t-2 border-dotted border-edge pt-6">
        <button type="button" onClick={onContinue} className={`${btn} w-full sm:w-auto`}>
          continue to delete
        </button>
      </div>
    </div>
  );
}

function Confirm({ me, preview, heading, h2, onBack, onDone }) {
  const id = useId();
  const [reauth, setReauth] = useState(!preview.recentSignIn);
  const [mode, setMode] = useState(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const provider = me.user.identities[0]?.provider;
  const ready = mode !== null && typed.trim().toLowerCase() === "delete" && !busy;

  function signInAgain() {
    try {
      sessionStorage.setItem(RESUME, "confirm");
    } catch {
      // ignore: they'll land on the first screen instead
    }
    window.location.assign(reauthUrl(provider));
  }

  async function submit(e) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount({ recoverable: mode === "recoverable" });
    } catch (err) {
      setBusy(false);
      if (err.status === 403 && err.data?.reauth) setReauth(true);
      else setError(err.message);
      return;
    }
    await dropLocal(partitionOf(me.user)).catch(() => {});
    onDone(mode === "recoverable");
  }

  const options = [
    ["now", "delete now", "Everything goes in one step. There's nothing to restore."],
    [
      "recoverable",
      `keep it recoverable for ${preview.recoveryDays} days`,
      `Everything stops now and share links turn off for good. Sign in within ${preview.recoveryDays} days to restore the rest.`,
    ],
  ];

  return (
    <div className="space-y-6">
      <h2 ref={heading} tabIndex={-1} className={h2}>
        Confirm it&apos;s you
      </h2>

      {reauth ? (
        <div className="space-y-3">
          <p className="max-w-prose text-sm text-zinc-300">
            Your last sign-in here was over 10 minutes ago. Sign in again with {PROVIDERS[provider] ?? provider} and you&apos;ll come back to this
            step.
          </p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={signInAgain} className={primary}>
              sign in again
            </button>
            <button type="button" onClick={onBack} className={btn}>
              back
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-6">
          <div role="radiogroup" aria-labelledby={`${id}-how`} className="space-y-3">
            <div id={`${id}-how`} className="text-sm font-medium text-zinc-100">
              How should it go?
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {options.map(([value, label, help]) => (
                <label key={value} className="block cursor-pointer">
                  <input
                    type="radio"
                    name={`${id}-mode`}
                    checked={mode === value}
                    onChange={() => setMode(value)}
                    aria-describedby={`${id}-${value}`}
                    className="peer sr-only"
                  />
                  <span
                    className="flex h-full flex-col gap-1 rounded-lg border border-zinc-600 bg-panel p-4 transition-colors
                      peer-checked:border-cyan-200 peer-checked:bg-cyan-200/10
                      peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cyan-200"
                  >
                    <span className="text-sm font-medium text-zinc-100">{label}</span>
                    <span id={`${id}-${value}`} className="text-sm text-zinc-400">
                      {help}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor={`${id}-type`} className="block text-sm font-medium text-zinc-100">
              Type <span className="font-mono">delete</span> to confirm
            </label>
            <input
              id={`${id}-type`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className={`${field} w-40`}
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-rose-200">
              {error}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={onBack} className={btn}>
              back
            </button>
            <button type="submit" disabled={!ready} className={danger}>
              {busy ? "deleting…" : mode === "recoverable" ? `delete my account (restorable for ${preview.recoveryDays} days)` : "delete my account"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Done({ recoverable, days, heading, h2 }) {
  return (
    <div className="space-y-4">
      <h2 ref={heading} tabIndex={-1} className={h2}>
        Your account is deleted
      </h2>
      {recoverable && (
        <p className="max-w-prose text-sm text-zinc-300">
          Changed your mind? Sign in within {days} days and we&apos;ll restore it. Share links stay off.
        </p>
      )}
      <p className="max-w-prose text-sm text-zinc-400">You&apos;re signed out, and the copies saved in this browser are wiped.</p>
      <a href="/" className={primary}>
        go to the start
      </a>
    </div>
  );
}
