import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2 } from "lucide-react";
import { Button, Input } from "glisse";
import { api, reauthUrl } from "../../api.js";
import { PROVIDERS, signOut } from "../AccountMenu.jsx";
import { dropLocal, partitionOf, plural } from "../../lib.js";
import { Feedback, Spinner, danger, link, primary, useConfirm } from "./ui.jsx";
import { useExport } from "./useExport.js";

// Honest deletion: what will happen, real alternatives, a sign-in again if the last one is more than
// ten minutes old, a deliberate choice of how, and a typed confirmation. No timers, no guilt,
// nothing pre-selected. The server enforces the same rules (recent sign-in, typed confirmation).

// Survives the sign-in-again round trip, which can only return to /settings/delete.
const RESUME = "sluicify:delete-step";
const readResume = () => {
  try {
    return sessionStorage.getItem(RESUME) === "confirm";
  } catch {
    return false;
  }
};

// Date only: the clean-up that purges a switched-off account runs hourly, so a time would promise too much.
const when = (ms) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "full" });

export function DeleteAccount({ me, save }) {
  const [preview, setPreview] = useState(null);
  const [step, setStep] = useState(() => (readResume() ? 2 : 1));
  const [done, setDone] = useState(null); // { recoverable, until }
  const heading = useRef(null);

  const load = useCallback(() => {
    api.deletePreview().then(setPreview, (err) => setPreview({ error: err.message, status: err.status }));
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
    if (next === 2) {
      setPreview(null); // wait for the server's date and "recent sign-in" before showing the step
      load();
    } else requestAnimationFrame(() => heading.current?.focus());
  }

  if (!preview) return <Spinner />;
  if (preview.error)
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-danger">
          {preview.status === 401 ? "Your sign-in has ended, so Sluicify can't show or delete your account. Sign in again to continue." : preview.error}
        </p>
        {preview.status !== 401 && (
          <Button
            type="button"
            onClick={() => {
              setPreview(null);
              load();
            }}
          >
            Try again
          </Button>
        )}
      </div>
    );

  const h2 = "font-display text-lg font-semibold tracking-tight text-ink rounded-sm focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
  if (done) return <Done done={done} heading={heading} h2={h2} />;
  if (step === 2)
    return (
      <Confirm
        me={me}
        preview={preview}
        h2={h2}
        onBack={() => go(1)}
        onDone={(result) => {
          setDone(result);
          requestAnimationFrame(() => heading.current?.focus());
        }}
      />
    );
  return <Overview me={me} preview={preview} save={save} reload={load} heading={heading} h2={h2} onContinue={() => go(2)} />;
}

// ---------------------------------------------------------------- 1. What deleting removes

function Overview({ me, preview, save, reload, heading, h2, onContinue }) {
  const [ask, dialog] = useConfirm();
  const [exp, download] = useExport();
  const tiles = [
    [preview.scans, preview.scans === 1 ? "saved scan" : "saved scans"],
    [preview.liveShares, preview.liveShares === 1 ? "live share link" : "live share links"],
    [preview.signIns, preview.signIns === 1 ? "linked sign-in" : "linked sign-ins"],
    [preview.sessions, preview.sessions === 1 ? "signed-in session" : "signed-in sessions"],
  ];

  async function clearScans() {
    const ok = await ask({
      title: "Delete all saved scans?",
      body: "Every saved scan is deleted and every share link stops working right away. Your account stays. This can't be undone.",
      confirm: "Delete all scans",
      destructive: true,
    });
    if (!ok) return;
    const err = await save(
      async () => {
        await api.clearScans();
        await dropLocal(partitionOf(me.user));
      },
      { done: "Scans deleted" },
    );
    if (!err) reload();
  }
  async function signOutEverywhere() {
    const ok = await ask({
      title: "Sign out everywhere?",
      body: `This ends ${plural(preview.sessions, "session")}, including this browser, so you will be signed out here too.`,
      confirm: "Sign out everywhere",
      destructive: true,
    });
    if (ok && !(await save(() => api.logoutAll(), { done: "Signing out", reload: false }))) signOut(me.user);
  }

  const option = "flex w-full items-center justify-between gap-3 border-t border-border py-3 text-left text-sm text-ink first:border-t-0 hover:text-accent";
  return (
    <div className="space-y-8">
      <section aria-labelledby="del-what">
        <h2 id="del-what" ref={heading} tabIndex={-1} className={h2}>
          What deleting removes
        </h2>
        <p className="mt-2 max-w-prose text-sm text-muted">Deleting your account permanently removes it and everything saved in it, as follows.</p>
        <ul className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map(([n, what]) => (
            <li key={what} className="rounded-lg border border-border bg-raised p-3">
              <div className="font-display text-2xl font-semibold text-ink tabular-nums">{n}</div>
              <div className="text-sm text-muted">{what}</div>
            </li>
          ))}
        </ul>
        {/* The one honest caveat (the privacy policy promises it), kept apart from the recovery choice. */}
        <p className="mt-3 max-w-prose text-sm text-muted">
          Backups can keep a copy for up to 8 days after deletion. That is separate from the {preview.recoveryDays}-day recovery option you can choose in the last step.
        </p>
      </section>

      <section aria-labelledby="del-other">
        <h2 id="del-other" className="font-mono text-xs uppercase tracking-wider text-faint">
          Other options
        </h2>
        <ul className="mt-2">
          <li>
            <button type="button" onClick={download} disabled={exp.state === "busy"} className={option}>
              <span>Download my data</span>
              <span className="text-xs text-muted">{exp.state === "busy" ? "Preparing…" : "JSON file"}</span>
            </button>
            <Feedback tone={exp.state === "error" ? "error" : "ok"}>{exp.state === "error" ? exp.text : exp.state === "done" ? "Download started." : ""}</Feedback>
          </li>
          <li>
            <button type="button" onClick={clearScans} className={option}>
              <span>Delete only my scans</span>
              <span className="text-xs text-muted">Keeps your account</span>
            </button>
          </li>
          <li>
            <a href="/settings/scans" className={option}>
              <span>Shorten how long things are kept</span>
              <span className="text-xs text-muted">Scans settings</span>
            </a>
          </li>
          <li>
            <button type="button" onClick={signOutEverywhere} className={option}>
              <span>Sign out everywhere</span>
              <span className="text-xs text-muted">Keeps your account</span>
            </button>
          </li>
        </ul>
      </section>

      <div className="flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:gap-5">
        <button type="button" onClick={onContinue} className={`${danger} w-full whitespace-nowrap sm:w-auto`}>
          Continue to delete
        </button>
        <p className="text-sm text-muted">This does not delete your account yet. You will confirm it is you and choose how to delete next.</p>
      </div>
      {dialog}
    </div>
  );
}

// ---------------------------------------------------------------- 2. Confirm it's you, then choose and confirm

function Confirm({ me, preview, h2, onBack, onDone }) {
  const id = useId();
  // The server says how recent the sign-in is (fetched on entering this step); a refused delete can add to it.
  const [aged, setReauth] = useState(false);
  const reauth = aged || !preview.recentSignIn;
  const [mode, setMode] = useState(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const provider = me.user.identities[0]?.provider;
  const providerName = PROVIDERS[provider] ?? provider;
  const ready = mode !== null && typed.trim().toLowerCase() === "delete" && !busy;
  const days = preview.recoveryDays;

  // Each view of this step takes focus when it appears (the heading, so a screen reader announces it).
  const focusHeading = useCallback((el) => el?.focus(), []);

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
      if (err.status === 403 && err.data?.reauth) setReauth(true); // the sign-in aged out meanwhile
      else setError(err.status === 401 ? "Your sign-in has ended, so nothing was deleted. Sign in again to continue." : err.message);
      return;
    }
    await dropLocal(partitionOf(me.user)).catch(() => {});
    onDone({ recoverable: mode === "recoverable", until: preview.recoverUntil });
  }

  if (reauth)
    return (
      <div className="space-y-5">
        <h2 ref={focusHeading} tabIndex={-1} className={h2}>
          Confirm it&apos;s you
        </h2>
        <p className="max-w-prose text-sm text-ink">
          For your safety, Sluicify asks you to sign in again with {providerName} before it lets you delete an account. This step only confirms it is you. Nothing is deleted yet.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant="filled" type="button" onClick={signInAgain}>
            Sign in again with {providerName}
          </Button>
          <Button type="button" onClick={onBack}>
            Back
          </Button>
        </div>
      </div>
    );

  const options = [
    ["now", "Delete now", "Permanently deletes your account and everything in it right away. This can't be undone."],
    [
      "recoverable",
      `Recoverable for ${days} days`,
      `Your account is switched off now and scheduled for permanent deletion on ${when(preview.recoverUntil)} (in your device's time zone). Sign in before then to undo it. Share links stay off.`,
    ],
  ];
  const label = mode === "now" ? "Delete permanently" : mode === "recoverable" ? `Delete with ${days}-day recovery` : "Delete account";

  return (
    <form onSubmit={submit} className="space-y-6">
      <div>
        <h2 ref={focusHeading} tabIndex={-1} className={h2}>
          Delete account
        </h2>
        <p className="mt-2 text-sm text-muted">Choose how to delete your account.</p>
      </div>

      <fieldset className="min-w-0">
        <legend className="sr-only">How to delete your account</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {options.map(([value, title, help]) => {
            const on = mode === value;
            return (
              <label key={value} className="block cursor-pointer">
                <input type="radio" name={`${id}-mode`} checked={on} onChange={() => setMode(value)} aria-describedby={`${id}-${value}`} className="peer sr-only" />
                <span
                  className="flex h-full gap-3 rounded-lg border border-strong bg-surface p-4 transition-colors duration-150
                    peer-checked:border-accent peer-checked:bg-accent-soft
                    peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus"
                >
                  <span aria-hidden className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border ${on ? "border-accent bg-accent text-accent-fg" : "border-strong"}`}>
                    {on && <Check size={12} strokeWidth={3} />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{title}</span>
                    <span id={`${id}-${value}`} className="mt-1 block text-sm text-muted">
                      {help}
                    </span>
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="space-y-2">
        <label htmlFor={`${id}-type`} className="block text-sm font-medium text-ink">
          Type <span className="font-mono">delete</span> to confirm account deletion
        </label>
        <Input
          id={`${id}-type`}
          value={typed}
          onValueChange={setTyped}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          style={{ width: "100%", maxWidth: "24rem" }}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}{" "}
          {error.startsWith("Your sign-in has ended") && (
            <a href="/" className={link}>
              Go to the start
            </a>
          )}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
        <Button type="button" onClick={onBack} disabled={busy}>
          Back
        </Button>
        <Button destructive type="submit" disabled={!ready} aria-busy={busy || undefined}>
          {busy && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden />}
          {busy ? "Deleting…" : label}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- 3. Done

function Done({ done, heading, h2 }) {
  // The account is gone, so this covers the signed-in settings chrome instead of sitting inside it.
  // It renders outside the app root, and the root goes inert so the old nav leaves the tab order
  // and the screen reader's view too.
  useEffect(() => {
    const root = document.getElementById("root");
    if (root) root.inert = true;
    return () => {
      if (root) root.inert = false;
    };
  }, []);
  return createPortal(
    <div role="region" aria-label="Account deleted" className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-desk p-6">
      <div className="w-full max-w-md space-y-4">
        <h2 ref={heading} tabIndex={-1} className={h2}>
          {done.recoverable ? "Your account is switched off" : "Your account is deleted"}
        </h2>
        {done.recoverable ? (
          <p className="max-w-prose text-sm text-ink">
            It is scheduled for permanent deletion on {when(done.until)} (your device&apos;s time zone). Sign in before then and we will restore it. Share links stay off.
          </p>
        ) : (
          <p className="max-w-prose text-sm text-ink">Your account and everything in it has been deleted. Backups can keep a copy for up to 8 days.</p>
        )}
        <a href="/" className={primary}>
          Go to the start
        </a>
      </div>
    </div>,
    document.body,
  );
}
