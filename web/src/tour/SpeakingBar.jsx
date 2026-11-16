import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { ChevronLeft, Pause, Play, SlidersHorizontal, Volume2 } from "lucide-react";
import { Window } from "../components/Window.jsx";
import { estimateStarts, loadStarts, splitWords, wordAt } from "./wordTiming.js";

// The tour's speaking bar: a small floating panel at the bottom centre with
// Curious's waveform, the line streaming word by word, and the controls.
// Tour.jsx owns the stepping and the spotlight; this only draws.

const BARS = 12;
// Resting silhouette for the progress-only wave (reduced motion, or no Web Audio).
const SHAPE = Array.from({ length: BARS }, (_, i) => 0.3 + 0.6 * Math.abs(Math.sin(i * 1.3 + 0.5)));
const SPEEDS = [0.9, 1, 1.1];

const focusRing = ""; // the global :focus-visible ring (2px, offset 2px) applies
const press = "active:scale-[.98] transition-[color,background-color,border-color,transform] duration-150 ease-sluice";
const iconBtn = `grid place-items-center size-11 sm:size-10 rounded-md border border-strong bg-surface text-ink hover:bg-raised disabled:opacity-40 disabled:pointer-events-none ${press} ${focusRing}`;
const menuRow = `w-full h-11 sm:h-9 px-2 flex items-center gap-2 rounded-md text-left hover:bg-wash/5 ${focusRing}`;

// Is the shared element loaded with this step's clip (not still the last one)?
const holds = (audio, clipId) => decodeURIComponent(audio.src).endsWith(`/${clipId}.mp3`);

// Run frame() every animation frame while active, and once whenever deps change.
function useFrames(active, frame, deps) {
  const tick = useEffectEvent(frame);
  useEffect(() => {
    tick();
    if (!active) return undefined;
    let raf = requestAnimationFrame(function loop() {
      tick();
      raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react/exhaustive-deps
  }, [active, ...deps]);
}

// Live bars from the analyser while the voice plays, flat when paused. With
// reduced motion (or no analyser) the bars stand still and fill with progress.
function Waveform({ narrator, clipId, still }) {
  const ref = useRef(null);
  const { audio, analyser } = narrator;
  const live = !still && analyser;
  const playing = narrator.playing && narrator.currentId === clipId;
  const data = useMemo(() => (analyser ? new Uint8Array(analyser.frequencyBinCount) : null), [analyser]);

  useFrames(
    playing,
    () => {
      const bars = ref.current?.children;
      if (!bars) return;
      if (live) {
        if (playing) analyser.getByteFrequencyData(data);
        for (let i = 0; i < BARS; i++) {
          // Low voices in the middle, higher bands out to the sides, tilted up a little.
          const band = 1 + Math.round(Math.abs(i - (BARS - 1) / 2) * 2);
          const level = playing ? (data[band] / 255) * (1 + band / 48) : 0;
          bars[i].style.transform = `scaleY(${Math.min(1, Math.max(0.08, level))})`;
          bars[i].style.opacity = "1";
        }
        return;
      }
      const done = holds(audio, clipId) && audio.duration ? audio.currentTime / audio.duration : 0;
      for (let i = 0; i < BARS; i++) {
        bars[i].style.transform = `scaleY(${SHAPE[i]})`;
        bars[i].style.opacity = i < Math.round(done * BARS) ? "1" : "0.3";
      }
    },
    [live, clipId],
  );

  return (
    <div ref={ref} aria-hidden="true" className="h-8 shrink-0 flex items-center gap-[3px]">
      {SHAPE.map((_, i) => (
        <span key={i} className="h-full w-[1.5px] rounded-full bg-ink will-change-transform" style={{ transform: "scaleY(.08)" }} />
      ))}
    </div>
  );
}

// The line, word by word in step with the voice: the current word bright,
// spoken words dimmer, the rest faint. Two lines show; it scrolls as it goes.
// Screen readers get the whole line once from the live region in Tour.jsx.
function StreamingCaption({ narrator, clipId, text, motion }) {
  const words = useMemo(() => splitWords(text), [text]);
  const [real, setReal] = useState(null); // start times from .words.json
  const [at, setAt] = useState(-1);
  const boxRef = useRef(null);
  const estimate = useRef({ duration: NaN, starts: null });
  const { audio, voice } = narrator;
  const playing = narrator.playing && narrator.currentId === clipId;

  useEffect(() => {
    let alive = true;
    loadStarts(voice, clipId).then((s) => alive && setReal(s?.length === words.length ? s : null));
    return () => {
      alive = false;
    };
  }, [voice, clipId, words]);

  useFrames(
    playing,
    () => {
      if (!holds(audio, clipId) || !Number.isFinite(audio.duration) || (audio.currentTime === 0 && !playing)) {
        setAt(-1);
        return;
      }
      let starts = real;
      if (!starts) {
        if (estimate.current.duration !== audio.duration) {
          estimate.current = { duration: audio.duration, starts: estimateStarts(words, audio.duration) };
        }
        starts = estimate.current.starts;
      }
      setAt(wordAt(starts, audio.currentTime));
    },
    [real, words],
  );

  // Keep the current word on the second visible line.
  useEffect(() => {
    const box = boxRef.current;
    const word = box?.children[at];
    if (!word) return;
    const line = parseFloat(getComputedStyle(box).lineHeight) || 21;
    box.scrollTo({ top: Math.max(0, word.offsetTop - line), behavior: motion ? "smooth" : "auto" });
  }, [at, motion]);

  return (
    <p ref={boxRef} aria-hidden="true" className="relative max-h-[3em] overflow-hidden text-sm leading-normal">
      {words.map((w, i) => (
        <span
          key={i}
          className={`transition-colors duration-150 ${i === at ? "text-ink" : i < at ? "text-muted" : "text-faint"}`}
        >
          {w}{" "}
        </span>
      ))}
    </p>
  );
}

function Switch({ checked, onChange, children }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={`${menuRow} text-ink`}>
      <span className="flex-1">{children}</span>
      <span aria-hidden="true" className={`relative h-5 w-9 rounded-md border ${checked ? "border-accent bg-accent-soft" : "border-strong bg-raised"}`}>
        <span
          className={`absolute top-0.5 size-3.5 rounded-sm transition-[left] duration-150 motion-reduce:transition-none ${
            checked ? "left-[18px] bg-accent" : "left-0.5 bg-muted"
          }`}
        />
      </span>
    </button>
  );
}

export function SpeakingBar({
  barRef,
  nextRef,
  steps,
  labels,
  index,
  narrator,
  motion,
  menu,
  setMenu,
  autoAdvance,
  setAutoAdvance,
  onGo,
  onClose,
}) {
  const step = steps[index];
  const last = index === steps.length - 1;
  const titleId = useId();
  const chaptersId = useId();
  const soundId = useId();
  const chaptersBtn = useRef(null);
  const menuRef = useRef(null);

  const sound = narrator?.enabled;
  const mine = narrator?.currentId === step.id;
  const hearing = sound && narrator.playing && mine;
  const blocked = sound && !narrator.muted && narrator.blocked && mine;
  const streaming = sound && !narrator.muted && mine && !narrator.failed && !narrator.blocked;

  function togglePlay() {
    if (hearing) narrator.stop();
    else if (narrator.muted) narrator.setMuted(false); // the tour starts the line once unmuted
    else narrator.play(step.id);
  }

  // A menu opens with focus on its first item; Esc (in Tour.jsx) or a click
  // outside the bar closes it.
  useEffect(() => {
    if (!menu) return undefined;
    (menuRef.current?.querySelector("[aria-current]") ?? menuRef.current?.querySelector("button"))?.focus();
    const outside = (e) => !barRef.current?.contains(e.target) && setMenu(null);
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menu, barRef, setMenu]);

  function toggleMenu(name) {
    setMenu(menu === name ? null : name);
  }

  function pick(i) {
    setMenu(null);
    onGo(i);
    chaptersBtn.current?.focus();
  }

  return (
    <div
      ref={barRef}
      className="fixed z-[61] left-1/2 -translate-x-1/2 w-max max-w-[min(42rem,calc(100%-24px))]"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}
    >
      <section aria-labelledby={titleId} className="flex flex-col items-center gap-2">
        <h2 id={titleId} className="sr-only">Curious · tour</h2>
        {/* Curious talking: the voice's wave and the line, in one quiet pill. */}
        <div className="float-layer w-fit max-w-full flex items-center gap-3 rounded-xl border border-ink/70 bg-desk px-3 py-2">
          {sound && !blocked && <Waveform narrator={narrator} clipId={step.id} still={!motion} />}
          {blocked && (
            <button
              type="button"
              onClick={() => narrator.play(step.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 h-11 sm:h-10 px-3 rounded-md border border-strong bg-surface text-xs font-medium text-ink hover:bg-raised ${press} ${focusRing}`}
            >
              <Volume2 className="size-4" aria-hidden="true" />
              Tap to hear
            </button>
          )}
          <div className="min-w-0 flex-1">
            {streaming ? (
              <StreamingCaption key={step.id} narrator={narrator} clipId={step.id} text={step.text} motion={motion} />
            ) : (
              <p aria-hidden="true" className="text-sm leading-normal text-ink">
                {step.text}
              </p>
            )}
            {index === 0 && <p className="mt-1 font-mono text-xs text-faint">Voice generated by A.I.</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl bg-desk/90 backdrop-blur p-1">
          <button type="button" className={iconBtn} onClick={() => onGo(index - 1)} disabled={index === 0} aria-label="Previous tip">
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          {sound && (
            <button
              type="button"
              className={`${iconBtn} rounded-full`}
              onClick={togglePlay}
              aria-label={hearing ? "Pause the narrator" : "Play the narrator"}
            >
              {hearing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
            </button>
          )}
          <button
            ref={nextRef}
            type="button"
            onClick={() => (last ? onClose(true) : onGo(index + 1))}
            className={`btn-primary ${press}`}
          >
            {last ? "Done" : "Next"}
          </button>
          <span className="ml-1 hidden sm:inline-flex items-center gap-1" aria-hidden="true">
            <kbd className="key-cap">←</kbd>
            <kbd className="key-cap">→</kbd>
          </span>
          {sound && narrator.failed && mine && <span className="ml-1 hidden sm:inline text-xs text-muted">Captions only</span>}
          <button
            ref={chaptersBtn}
            type="button"
            onClick={() => toggleMenu("chapters")}
            aria-expanded={menu === "chapters"}
            aria-controls={chaptersId}
            className={`h-11 sm:h-10 px-2 rounded-md font-mono text-xs text-muted hover:text-ink hover:bg-wash/5 ${press}`}
          >
            {index + 1}/{steps.length}
          </button>
          {sound && (
            <button
              type="button"
              className={iconBtn}
              onClick={() => toggleMenu("sound")}
              aria-expanded={menu === "sound"}
              aria-controls={soundId}
                aria-label="Sound and pace"
            >
              <SlidersHorizontal className="size-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onClose(false)}
            className={`inline-flex items-center gap-2 h-11 sm:h-10 px-2.5 rounded-md text-sm text-muted hover:text-ink hover:bg-wash/5 ${press}`}
          >
            Skip tour <kbd className="key-cap hidden sm:inline-flex" aria-hidden="true">Esc</kbd>
          </button>
        </div>
      </section>

      {menu === "chapters" && (
        <div ref={menuRef} id={chaptersId} className="absolute bottom-full right-0 mb-2 w-64 max-w-full">
          <Window title="Chapters" className="float-layer" bodyClassName="p-1">
            <ol className="max-h-72 overflow-y-auto text-sm">
              {steps.map((s, i) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => pick(i)}
                    aria-current={i === index ? "step" : undefined}
                    className={`${menuRow} ${i === index ? "bg-accent-soft text-ink font-medium" : "text-muted hover:text-ink"}`}
                  >
                    <span className="w-5 text-right font-mono text-xs text-faint tabular-nums">{i + 1}</span>
                    {labels[s.id] ?? s.id}
                  </button>
                </li>
              ))}
            </ol>
          </Window>
        </div>
      )}

      {menu === "sound" && sound && (
        <div ref={menuRef} id={soundId} className="absolute bottom-full right-0 mb-2 w-64 max-w-full">
          <Window title="Sound" className="float-layer" bodyClassName="p-1 text-sm">
            <Switch checked={narrator.muted} onChange={(v) => narrator.setMuted(v)}>
              Mute
            </Switch>
            <div role="group" aria-label="Speed" className="px-2 py-1.5 flex items-center gap-1">
              <span className="flex-1 text-ink" aria-hidden="true">
                Speed
              </span>
              {SPEEDS.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={narrator.speed === v}
                  onClick={() => narrator.setSpeed(v)}
                  className={`h-11 sm:h-8 min-w-11 sm:min-w-10 px-2 rounded-md border font-mono text-xs tabular-nums ${
                    narrator.speed === v ? "border-accent bg-accent-soft text-ink" : "border-strong text-muted hover:text-ink hover:bg-wash/5"
                  } ${press} ${focusRing}`}
                >
                  {v}×
                </button>
              ))}
            </div>
            <Switch checked={autoAdvance} onChange={setAutoAdvance}>
              Auto-advance
            </Switch>
          </Window>
        </div>
      )}
    </div>
  );
}
