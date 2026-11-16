import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { api } from "../api.js";
import { NARRATION } from "./script.js";
import { SpeakingBar } from "./SpeakingBar.jsx";

// The guided tour: a spotlight on the real interface (elements tagged
// data-tour="…") and the speaking bar at the bottom, which plays each step's
// line as it arrives. The app does the moving around in onStep (switch tab,
// select a request); the tour waits for it, finds the target, and lights it.

export const TOUR_STEPS = NARRATION.filter((c) => c.part === "tour");

// Short names for the chapter menu.
const LABELS = {
  "tour-intro": "The sample",
  address: "The address box",
  verdict: "The verdict",
  consent: "Quick facts",
  companies: "Companies",
  requests: "Requests",
  detail: "One request up close",
  media: "Media",
  cookies: "Cookies",
  freshness: "Fresh or stale",
  sharing: "Sharing",
  history: "Your scans",
  settings: "Settings",
};

const PAD = 6; // spotlight around the target
const CLEAR = 16; // space kept between the target and the bar
const FIND_MS = 1000;
const AUTO_KEY = "sluicify:tour-auto-advance";

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

const wantsMotion = (pref) =>
  pref === "on" ? false : pref === "off" ? true : !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function readAuto() {
  try {
    return localStorage.getItem(AUTO_KEY) === "1";
  } catch {
    return false;
  }
}

// Bring the target into view above the bar: scroll-margin makes
// scrollIntoView treat the bar's height as part of the target, so a centred
// target lands in the space above it.
function reveal(el, bar, smooth) {
  const covered = bar ? window.innerHeight - bar.getBoundingClientRect().top : 0;
  const room = window.innerHeight - covered - CLEAR * 2;
  const tall = el.getBoundingClientRect().height > room;
  const before = el.style.scrollMarginBottom;
  el.style.scrollMarginBottom = `${covered + CLEAR}px`;
  el.scrollIntoView({ block: tall || window.innerWidth < 640 ? "start" : "center", inline: "nearest", behavior: smooth ? "smooth" : "auto" });
  el.style.scrollMarginBottom = before; // the scroll target is already fixed
}

export function Tour({ narrator, startAt, onStep, onClose, reduceMotion = "system" }) {
  const [index, setIndex] = useState(() =>
    typeof startAt === "number" ? clamp(startAt, 0, TOUR_STEPS.length - 1) : Math.max(0, TOUR_STEPS.findIndex((s) => s.id === startAt)),
  );
  const [target, setTarget] = useState(null); // the element being pointed at
  const [found, setFound] = useState(false); // the first lookup is over (later steps keep the old spot until the new one is found)
  const [rect, setRect] = useState(null); // { el, top, left, width, height }
  const [menu, setMenu] = useState(null); // "chapters" | "sound" | null
  const [autoAdvance, setAutoState] = useState(readAuto);
  const [said, setSaid] = useState(""); // the live region's text, set once the step is on screen (so the first line is announced too)
  const barRef = useRef(null);
  const nextRef = useRef(null);
  const captionId = useId();

  const step = TOUR_STEPS[index];
  const last = index === TOUR_STEPS.length - 1;
  const motion = wantsMotion(reduceMotion);
  const spot = found && target && rect?.el === target ? rect : null;
  const enabled = narrator?.enabled;
  const muted = narrator?.muted;

  const runStep = useEffectEvent((s) => onStep?.(s));
  const smooth = useEffectEvent(() => motion);

  // Go to a step: let the app get there first, then find what to point at.
  useEffect(() => {
    let alive = true;
    let raf = 0;
    api.saveOnboarding({ tour: { chapter: step.id, finished: false } }).catch(() => {});
    (async () => {
      try {
        await runStep(step);
      } catch {
        // the app couldn't get there; point at whatever is on screen
      }
      const started = performance.now();
      const look = () => {
        if (!alive) return;
        const el = document.querySelector(`[data-tour="${CSS.escape(step.target)}"]`);
        if (!el && performance.now() - started < FIND_MS) {
          raf = requestAnimationFrame(look);
          return;
        }
        if (el) reveal(el, barRef.current, smooth());
        setTarget(el);
        setFound(true);
        setSaid(step.text);
      };
      if (alive) look();
    })();
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [step]);

  // Say each step's line as it arrives (and again when unmuted). If the browser
  // wants a click first, the bar shows "tap to hear".
  const speak = useEffectEvent(() => {
    if (!narrator) return;
    if (!narrator.enabled || narrator.muted) narrator.stop();
    else narrator.play(step.id);
  });
  useEffect(() => speak(), [step, enabled, muted]);

  // Auto-advance (off by default): move on when this step's line ends.
  const ended = useEffectEvent(() => {
    if (autoAdvance && !last && narrator?.currentId === step.id) go(index + 1);
  });
  const audio = narrator?.audio;
  useEffect(() => {
    if (!audio) return undefined;
    const onEnded = () => ended();
    audio.addEventListener("ended", onEnded);
    return () => audio.removeEventListener("ended", onEnded);
  }, [audio]);

  // Follow the target as the page scrolls or resizes; link it to the caption.
  useEffect(() => {
    if (!target) return undefined;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = target.getBoundingClientRect();
        setRect({ el: target, top: r.top, left: r.left, width: r.width, height: r.height });
      });
    };
    const before = target.getAttribute("aria-describedby");
    target.setAttribute("aria-describedby", [before, captionId].filter(Boolean).join(" "));
    const ro = new ResizeObserver(measure); // also takes the first measurement
    ro.observe(target);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      if (before === null) target.removeAttribute("aria-describedby");
      else target.setAttribute("aria-describedby", before);
    };
  }, [target, captionId]);

  // The bar rises in, focus starts on Next, and goes back where it was when
  // the tour ends (which also stops the voice).
  const quiet = useEffectEvent(() => narrator?.stop());
  useEffect(() => {
    const before = document.activeElement;
    nextRef.current?.focus({ preventScroll: true });
    barRef.current?.animate(
      smooth() ? [{ opacity: 0, translate: "0 8px" }, { opacity: 1, translate: "0 0" }] : [{ opacity: 0 }, { opacity: 1 }],
      { duration: 180, easing: "ease-out" },
    );
    return () => {
      quiet();
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  function go(to) {
    if (to < 0 || to >= TOUR_STEPS.length) return;
    setMenu(null);
    setIndex(to);
  }

  function close(finished) {
    narrator?.stop();
    api.saveOnboarding({ tour: { chapter: step.id, finished } }).catch(() => {});
    onClose?.({ finished });
  }

  function setAutoAdvance(value) {
    setAutoState(value);
    try {
      localStorage.setItem(AUTO_KEY, value ? "1" : "0");
    } catch {
      // storage blocked: it just won't be remembered
    }
  }

  // Keys: Esc closes a menu or skips the tour, left/right move, Space plays or
  // pauses, Tab stays in the bar. Captured first so the app's own shortcuts
  // don't also act while the tour is open.
  const onKey = useEffectEvent((e) => {
    const bar = barRef.current;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (menu) {
        bar?.querySelector("[aria-expanded='true']")?.focus();
        setMenu(null);
      } else close(false);
      return;
    }
    if (e.key === "Tab" && bar) {
      const items = [...bar.querySelectorAll("button:not([disabled])")];
      if (!items.length) return;
      const at = items.indexOf(document.activeElement);
      const inside = bar.contains(document.activeElement);
      const to = !inside ? 0 : e.shiftKey && at <= 0 ? items.length - 1 : !e.shiftKey && at === items.length - 1 ? 0 : null;
      if (to !== null) {
        e.preventDefault();
        items[to].focus();
      }
      return;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "ArrowLeft") go(index - 1);
      else if (last) close(true);
      else go(index + 1);
      return;
    }
    // Space on a button presses that button; anywhere else it plays or pauses.
    if (e.key === " " && narrator?.enabled && !/^(BUTTON|A|SUMMARY)$/.test(e.target.tagName)) {
      e.preventDefault();
      e.stopPropagation();
      if (narrator.playing && narrator.currentId === step.id) narrator.stop();
      else if (narrator.muted) narrator.setMuted(false);
      else narrator.play(step.id);
    }
  });
  useEffect(() => {
    const handler = (e) => onKey(e);
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, []);

  return (
    <>
      {/* Dim everything but the target; clicks pass through (the tour is non-modal). */}
      {spot ? (
        <div
          aria-hidden="true"
          className="fixed z-[60] pointer-events-none rounded-lg"
          style={{
            top: spot.top - PAD,
            left: spot.left - PAD,
            width: spot.width + PAD * 2,
            height: spot.height + PAD * 2,
            boxShadow: "0 0 0 2px rgb(var(--c-focus)), 0 0 0 9999px rgba(0, 0, 0, 0.6)",
            transition: motion ? "top 200ms cubic-bezier(.2,0,0,1), left 200ms cubic-bezier(.2,0,0,1), width 200ms cubic-bezier(.2,0,0,1), height 200ms cubic-bezier(.2,0,0,1)" : undefined,
          }}
        />
      ) : (
        found && <div aria-hidden="true" className="fixed inset-0 z-[60] pointer-events-none bg-desk/60" />
      )}

      {/* The whole line, once per step, for screen readers (the bar streams it word by word). */}
      <p id={captionId} className="sr-only" aria-live="polite">
        {said}
      </p>

      <SpeakingBar
        barRef={barRef}
        nextRef={nextRef}
        steps={TOUR_STEPS}
        labels={LABELS}
        index={index}
        narrator={narrator}
        motion={motion}
        menu={menu}
        setMenu={setMenu}
        autoAdvance={autoAdvance}
        setAutoAdvance={setAutoAdvance}
        onGo={go}
        onClose={close}
      />
    </>
  );
}
