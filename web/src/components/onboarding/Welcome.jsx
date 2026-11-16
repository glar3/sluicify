import { useLayoutEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Square, Volume2 } from "lucide-react";
import { api } from "../../api.js";
import { clipById } from "../../tour/script.js";
import { Window } from "../Window.jsx";
import { Logo } from "../Logo.jsx";

// The welcome: four short screens over the app on the first sign-in. Nothing
// is required, nothing is pre-selected, "skip for now" is always there, and
// each screen is saved as you go so it resumes where it left off.

const SCREENS = [
  { clip: "welcome", why: "Shown only to you, and on a share if you choose." },
  { clip: "found-us", why: "It helps us see where people come from." },
  { clip: "purpose", why: "It helps us explain the parts you'll use most." },
  { clip: "tour-offer", why: "It runs on a sample scan, so nothing real is loaded." },
];

const FOUND = [
  ["friend", "A friend or coworker"],
  ["search", "Search"],
  ["social", "Social media"],
  ["news", "News, a blog or newsletter"],
  ["other", "Somewhere else"],
  ["none", "Prefer not to say"],
];

const PURPOSE = [
  ["check", "See what a site tracks"],
  ["debug", "Debug my own site"],
  ["research", "Research or journalism"],
  ["media", "Find media and streams"],
  ["curious", "Just curious"],
  ["other", "Something else"],
];

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const textBtn = "btn-ghost";
const primaryBtn = "btn-primary";
const choiceBtn = "min-h-14 px-4 py-3 rounded-lg border border-strong bg-surface text-left text-ink hover:bg-raised transition-colors duration-150 disabled:opacity-60";
const field = "w-full h-11 px-3 rounded-lg bg-raised border border-strong text-ink placeholder:text-faint";

// One multiple-choice question as plain rows, with a short "other" line.
function Choices({ legend, options, value, onChange, other, onOther, otherLabel }) {
  return (
    <fieldset>
      <legend className="sr-only">{legend}</legend>
      <div className="grid sm:grid-cols-2 gap-2">
        {options.map(([key, label]) => (
          <label key={key} className="cursor-pointer">
            <input type="radio" name={legend} value={key} checked={value === key} onChange={() => onChange(key)} className="peer sr-only" />
            <span className="flex items-center h-11 px-3 rounded-lg border border-strong bg-surface text-sm text-muted hover:bg-raised hover:text-ink transition-colors duration-150 peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:font-medium peer-checked:text-ink peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus">
              {label}
            </span>
          </label>
        ))}
      </div>
      {value === "other" && (
        <label className="block mt-4">
          <span className="sr-only">{otherLabel}</span>
          <input
            className={field}
            value={other}
            onChange={(e) => onOther(e.target.value)}
            maxLength={100}
            placeholder={`${otherLabel} (optional)`}
          />
        </label>
      )}
    </fieldset>
  );
}

export function Welcome({ me, narrator, onDone, reload }) {
  const user = me?.user;
  const saved = user?.onboarding ?? {};
  // Resume at the first screen not answered yet.
  const [step, setStep] = useState(saved.purpose ? 3 : saved.foundVia ? 2 : user?.displayName ? 1 : 0);
  const [name, setName] = useState(user?.displayName ?? "");
  const [foundVia, setFoundVia] = useState(saved.foundVia ?? null);
  const [foundOther, setFoundOther] = useState(saved.foundOther ?? "");
  const [purpose, setPurpose] = useState(saved.purpose ?? null);
  const [purposeOther, setPurposeOther] = useState(saved.purposeOther ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const listening = useRef(false); // started the narrator on purpose, so keep it going
  const windowRef = useRef(null);
  const nameRef = useRef(name);

  const screen = SCREENS[step];
  const hearing = narrator?.playing && narrator.currentId === screen.clip;

  useLayoutEffect(() => {
    windowRef.current?.animate(
      reducedMotion()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [{ opacity: 0, scale: 0.98 }, { opacity: 1, scale: 1 }],
      { duration: 200, easing: "cubic-bezier(.2,0,0,1)" },
    );
  }, []);

  function go(to) {
    setError("");
    setStep(to);
    if (listening.current) narrator?.play(SCREENS[to].clip);
    else narrator?.stop();
  }

  function hear() {
    if (hearing) {
      listening.current = false;
      narrator.stop();
    } else {
      listening.current = true;
      narrator.play(screen.clip);
    }
  }

  async function close(result, body) {
    setBusy(true);
    narrator?.stop();
    // Don't trap anyone here if saving fails; at worst the welcome shows again.
    await api.saveOnboarding(body).catch(() => {});
    onDone(result);
    reload();
  }

  async function next(e) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (step === 0) {
        const clean = name.trim();
        if (clean !== (nameRef.current ?? "")) {
          const { displayName } = await api.updateProfile(clean || null);
          nameRef.current = displayName ?? "";
        }
      } else if (step === 1 && foundVia) {
        await api.saveOnboarding({ foundVia, foundOther: foundVia === "other" ? foundOther.trim() || null : null });
      } else if (step === 2 && purpose) {
        await api.saveOnboarding({ purpose, purposeOther: purpose === "other" ? purposeOther.trim() || null : null });
      }
      go(step + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const skip = () => close("skipped", { done: "skipped" });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && skip()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <Dialog.Content
          onPointerDownOutside={(e) => e.preventDefault()}
          className="float-layer fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl focus:outline-none"
        >
          <div ref={windowRef}>
            <Window
              title={
                <Dialog.Title asChild>
                  <span>Welcome</span>
                </Dialog.Title>
              }
              right={<span className="tabular-nums">{step + 1} of {SCREENS.length}</span>}
            >
              <form onSubmit={next} className="p-4 sm:p-6">
                {/* One box: Curious says the line (the question), and the answer goes right in it. */}
                <div className="rounded-lg border border-border bg-raised p-4 sm:p-5">
                  <div className="flex gap-3">
                    <Logo busy={hearing} className="size-9 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-ink">{clipById[screen.clip].text}</p>
                      {narrator?.enabled && (
                        <button
                          type="button"
                          onClick={hear}
                          aria-pressed={hearing}
                          className="mt-2 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-strong bg-surface text-xs font-medium text-ink hover:bg-raised transition-colors duration-150"
                        >
                          {hearing ? <Square className="size-3.5" aria-hidden="true" /> : <Volume2 className="size-3.5" aria-hidden="true" />}
                          {hearing ? "Stop" : "Hear this"}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mt-4">
                    {step === 0 && (
                      <label className="block">
                        <span className="sr-only">Your name</span>
                        <input
                          className={field}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          maxLength={40}
                          autoComplete="nickname"
                          placeholder="Your name, only you see it"
                          aria-invalid={Boolean(error) || undefined}
                          aria-describedby={error ? "welcome-error" : undefined}
                        />
                      </label>
                    )}
                    {step === 1 && (
                      <Choices
                        legend="How did you find us?"
                        options={FOUND}
                        value={foundVia}
                        onChange={setFoundVia}
                        other={foundOther}
                        onOther={setFoundOther}
                        otherLabel="Where"
                      />
                    )}
                    {step === 2 && (
                      <Choices
                        legend="What brings you here?"
                        options={PURPOSE}
                        value={purpose}
                        onChange={setPurpose}
                        other={purposeOther}
                        onOther={setPurposeOther}
                        otherLabel="What for"
                      />
                    )}
                    {step === 3 && (
                      <div className="grid sm:grid-cols-2 gap-3">
                        <button type="button" disabled={busy} className={choiceBtn} onClick={() => close("tour", { done: "completed" })}>
                          <span className="block font-display font-semibold">Show me around</span>
                          <span className="block font-mono text-xs text-muted">About 2 min</span>
                        </button>
                        <button type="button" disabled={busy} className={choiceBtn} onClick={() => close("explore", { done: "completed" })}>
                          <span className="block font-display font-semibold">I&apos;ll explore on my own</span>
                        </button>
                      </div>
                    )}
                    {error && (
                      <p id="welcome-error" role="alert" className="mt-2 text-sm text-danger">
                        {error}
                      </p>
                    )}
                  </div>
                  <Dialog.Description className="sr-only">{screen.why}</Dialog.Description>
                </div>

                <div className="mt-6 pt-4 border-t border-border flex items-center gap-1">
                  {step > 0 && (
                    <button type="button" className={textBtn} disabled={busy} onClick={() => go(step - 1)}>
                      Back
                    </button>
                  )}
                  <button type="button" className={textBtn} disabled={busy} onClick={skip}>
                    Skip for now
                  </button>
                  {step < 3 && (
                    <button type="submit" className={`${primaryBtn} ml-auto`} disabled={busy}>
                      Next
                    </button>
                  )}
                </div>
              </form>
            </Window>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
