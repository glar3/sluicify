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
  { clip: "welcome", tint: "from-cyan-200/10", why: "Shown only to you, and on a share if you choose." },
  { clip: "found-us", tint: "from-amber-200/10", why: "It helps us see where people come from." },
  { clip: "purpose", tint: "from-rose-200/10", why: "It helps us explain the parts you'll use most." },
  { clip: "tour-offer", tint: "from-cyan-200/10", why: "It runs on a sample scan, so nothing real is loaded." },
];

const FOUND = [
  ["friend", "a friend or coworker"],
  ["search", "search"],
  ["social", "social media"],
  ["news", "news, a blog or newsletter"],
  ["other", "somewhere else"],
  ["none", "prefer not to say"],
];

const PURPOSE = [
  ["check", "see what a site tracks"],
  ["debug", "debug my own site"],
  ["research", "research or journalism"],
  ["media", "find media and streams"],
  ["curious", "just curious"],
  ["other", "something else"],
];

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const textBtn = "h-10 px-3 rounded-lg text-sm text-zinc-400 hover:text-zinc-100 active:scale-[.97] transition-[color,transform] duration-[120ms] focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2 disabled:opacity-50";
const primaryBtn = "h-10 px-5 rounded-xl bg-cyan-200 text-[#062a30] font-display font-bold hover:bg-cyan-100 active:scale-[.97] transition-[background-color,transform] duration-[120ms] focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2 disabled:opacity-60";
const choiceBtn = "min-h-14 px-4 py-3 rounded-xl border border-zinc-600 text-left text-zinc-100 hover:border-zinc-400 hover:bg-bar active:scale-[.97] transition-[border-color,background-color,transform] duration-[120ms] focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2 disabled:opacity-60";
const field = "w-full h-11 px-3 rounded-lg bg-panel border border-zinc-600 text-zinc-100 placeholder:text-zinc-600 focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2";

// One multiple-choice question: pill radios, with a short "other" line.
function Choices({ legend, options, value, onChange, other, onOther, otherLabel }) {
  return (
    <fieldset>
      <legend className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
        {legend}
      </legend>
      <div className="mt-4 flex flex-wrap gap-2">
        {options.map(([key, label]) => (
          <label key={key} className="cursor-pointer">
            <input type="radio" name={legend} value={key} checked={value === key} onChange={() => onChange(key)} className="peer sr-only" />
            <span className="inline-flex items-center h-10 px-4 rounded-full border border-zinc-600 text-sm text-zinc-300 hover:border-zinc-400 hover:text-zinc-100 transition-colors duration-150 peer-checked:border-cyan-200 peer-checked:bg-cyan-200/15 peer-checked:text-zinc-100 peer-focus-visible:outline-2 peer-focus-visible:outline-cyan-200 peer-focus-visible:outline-offset-2">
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
        : [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }],
      { duration: 360, easing: "cubic-bezier(.2,.7,.25,1)" },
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
        <Dialog.Overlay className="fixed inset-0 z-50 bg-desk/90 backdrop-blur-[2px]" />
        <Dialog.Content
          onPointerDownOutside={(e) => e.preventDefault()}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl focus:outline-none"
        >
          <div ref={windowRef}>
            <Window
              title={
                <Dialog.Title asChild>
                  <span>welcome</span>
                </Dialog.Title>
              }
              right={`${step + 1} of ${SCREENS.length}`}
            >
              <form onSubmit={next} className="p-4 sm:p-6">
                {/* Curious says the screen's line; the caption always shows. */}
                <div className={`flex gap-3 rounded-2xl bg-gradient-to-b ${screen.tint} to-transparent border border-edge p-4`}>
                  <Logo busy={hearing} className="size-9 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm text-zinc-300">{clipById[screen.clip].text}</p>
                    {narrator?.enabled && (
                      <div className="mt-2 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={hear}
                          aria-pressed={hearing}
                          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-zinc-600 font-mono text-xs text-zinc-200 hover:border-zinc-400 active:scale-[.97] transition-transform duration-[120ms] focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2"
                        >
                          {hearing ? <Square className="size-3.5" aria-hidden="true" /> : <Volume2 className="size-3.5" aria-hidden="true" />}
                          {hearing ? "stop" : "hear this"}
                        </button>
                        {narrator.failed && narrator.currentId === screen.clip && (
                          <span className="font-mono text-xs text-zinc-500">no audio for this one yet</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-6 flex gap-3">
                  <span className="size-7 shrink-0 grid place-items-center rounded-full bg-zinc-100 text-zinc-900 text-sm font-semibold" aria-hidden="true">
                    {step + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    {step === 0 && (
                      <label className="block">
                        <span className="block font-display text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
                          what should I call you?
                        </span>
                        <input
                          className={`${field} mt-4`}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          maxLength={40}
                          autoComplete="nickname"
                          placeholder="your name (optional)"
                          aria-describedby="welcome-rules"
                          aria-invalid={Boolean(error) || undefined}
                        />
                        <span id="welcome-rules" className="block mt-2 font-mono text-xs text-zinc-500">
                          2–40 letters, numbers, spaces or . &apos; _ -
                        </span>
                      </label>
                    )}
                    {step === 1 && (
                      <Choices
                        legend="how did you find us?"
                        options={FOUND}
                        value={foundVia}
                        onChange={setFoundVia}
                        other={foundOther}
                        onOther={setFoundOther}
                        otherLabel="where"
                      />
                    )}
                    {step === 2 && (
                      <Choices
                        legend="what brings you here?"
                        options={PURPOSE}
                        value={purpose}
                        onChange={setPurpose}
                        other={purposeOther}
                        onOther={setPurposeOther}
                        otherLabel="what for"
                      />
                    )}
                    {step === 3 && (
                      <>
                        <h3 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">want a quick tour?</h3>
                        <div className="mt-4 grid sm:grid-cols-2 gap-3">
                          <button type="button" disabled={busy} className={choiceBtn} onClick={() => close("tour", { done: "completed" })}>
                            <span className="block font-display font-semibold">show me around</span>
                            <span className="block font-mono text-xs text-zinc-500">about 2 min</span>
                          </button>
                          <button type="button" disabled={busy} className={choiceBtn} onClick={() => close("explore", { done: "completed" })}>
                            <span className="block font-display font-semibold">i&apos;ll explore on my own</span>
                            <span className="block font-mono text-xs text-zinc-500">replay it from settings</span>
                          </button>
                        </div>
                      </>
                    )}
                    <Dialog.Description className="mt-3 text-sm text-zinc-400">
                      {screen.why}
                    </Dialog.Description>
                    {error && (
                      <p role="alert" className="mt-3 text-sm text-rose-300">
                        {error}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t-2 border-dotted border-edge flex items-center gap-1">
                  {step > 0 && (
                    <button type="button" className={textBtn} disabled={busy} onClick={() => go(step - 1)}>
                      back
                    </button>
                  )}
                  <button type="button" className={textBtn} disabled={busy} onClick={skip}>
                    skip for now
                  </button>
                  {step < 3 && (
                    <button type="submit" className={`${primaryBtn} ml-auto`} disabled={busy}>
                      next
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
