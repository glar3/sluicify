import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { ListOrdered, Pause, Play, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { api } from "../api.js";
import { Window } from "../components/Window.jsx";
import { NARRATION } from "./script.js";

// The guided tour: a spotlight on the real interface (elements tagged
// data-tour="…") and a small non-modal popover with the narrator's line.
// The app does the moving around in onStep (switch tab, select a request);
// the tour waits for it, finds the target, and points at it.

export const TOUR_STEPS = NARRATION.filter((c) => c.part === "tour");

// Short names for the chapter list.
const LABELS = {
  "tour-intro": "the sample",
  address: "the address box",
  verdict: "the verdict",
  consent: "quick facts",
  companies: "companies",
  requests: "requests",
  detail: "one request up close",
  media: "media",
  cookies: "cookies",
  freshness: "fresh or stale",
  sharing: "sharing",
  history: "your scans",
  settings: "settings",
};

const GAP = 14; // popover to spotlight
const PAD = 6; // spotlight around the target
const EDGE = 8; // keep clear of the viewport edge
const FIND_MS = 1000;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));

// Below, else above, else beside, else wherever it fits; never off screen.
function place(rect, w, h, vw, vh) {
  if (!rect) return { top: (vh - h) / 2, left: (vw - w) / 2, side: null };
  const t = { top: rect.top - PAD, left: rect.left - PAD, bottom: rect.top + rect.height + PAD, right: rect.left + rect.width + PAD };
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const left = clamp(cx - w / 2, EDGE, vw - w - EDGE);
  const top = clamp(cy - h / 2, EDGE, vh - h - EDGE);
  if (t.bottom + GAP + h <= vh - EDGE) return { top: t.bottom + GAP, left, side: "below", nub: clamp(cx - left, 18, w - 18) };
  if (t.top - GAP - h >= EDGE) return { top: t.top - GAP - h, left, side: "above", nub: clamp(cx - left, 18, w - 18) };
  if (t.right + GAP + w <= vw - EDGE) return { top, left: t.right + GAP, side: "right", nub: clamp(cy - top, 18, h - 18) };
  if (t.left - GAP - w >= EDGE) return { top, left: t.left - GAP - w, side: "left", nub: clamp(cy - top, 18, h - 18) };
  return { top: vh - h - EDGE, left: vw - w - EDGE, side: null }; // the target fills the screen
}

// The 10px square that points at the target, sitting on the popover's edge.
const NUB = {
  below: (n) => ({ top: -5, left: n - 5, transform: "rotate(45deg)" }),
  above: (n) => ({ bottom: -5, left: n - 5, transform: "rotate(225deg)" }),
  right: (n) => ({ left: -5, top: n - 5, transform: "rotate(-45deg)" }),
  left: (n) => ({ right: -5, top: n - 5, transform: "rotate(135deg)" }),
};

const wantsMotion = (pref) =>
  pref === "on" ? false : pref === "off" ? true : !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Each tip fades and rises in (fade only with reduced motion); focus stays in the popover.
function enter(pop, motion) {
  if (!pop) return;
  if (!pop.contains(document.activeElement)) pop.focus({ preventScroll: true });
  pop.animate(
    motion ? [{ opacity: 0, translate: "0 4px" }, { opacity: 1, translate: "0 0" }] : [{ opacity: 0 }, { opacity: 1 }],
    { duration: 180, easing: "ease-out" },
  );
}

const iconBtn = "grid place-items-center size-10 rounded-md border border-zinc-600 text-zinc-200 hover:border-zinc-400 active:scale-[.97] transition-transform duration-[120ms] focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2";
const textBtn = "h-9 px-2.5 rounded-lg text-sm text-zinc-400 hover:text-zinc-100 active:scale-[.97] transition-[color,transform] duration-[120ms] focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2 disabled:opacity-40 disabled:pointer-events-none";

export function Tour({ narrator, startAt, onStep, onClose, reduceMotion = "system" }) {
  const [index, setIndex] = useState(() =>
    typeof startAt === "number" ? clamp(startAt, 0, TOUR_STEPS.length - 1) : Math.max(0, TOUR_STEPS.findIndex((s) => s.id === startAt)),
  );
  const [target, setTarget] = useState(null); // the element being pointed at
  const [found, setFound] = useState(false); // the first lookup is over (later steps keep the old spot until the new one is found)
  const [rect, setRect] = useState(null); // { el, top, left, width, height }
  const [size, setSize] = useState(null); // the popover's own size
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [chapters, setChapters] = useState(false);
  const popRef = useRef(null);
  const listening = useRef(false); // the person pressed play, so keep narrating
  const titleId = useId();
  const captionId = useId();

  const step = TOUR_STEPS[index];
  const last = index === TOUR_STEPS.length - 1;
  const motion = wantsMotion(reduceMotion);
  const phone = viewport.w < 640;
  const hearing = narrator?.playing && narrator.currentId === step.id;
  const spot = found && target && rect?.el === target ? rect : null;
  const pos = size && !phone ? place(spot, size.w, size.h, viewport.w, viewport.h) : null;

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
        el?.scrollIntoView({ block: window.innerWidth < 640 ? "start" : "center", inline: "nearest", behavior: smooth() ? "smooth" : "auto" });
        setTarget(el);
        setFound(true);
      };
      if (alive) look();
    })();
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
    };
  }, [step]);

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
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("scroll", measure, true);
      if (before === null) target.removeAttribute("aria-describedby");
      else target.setAttribute("aria-describedby", before);
    };
  }, [target, captionId]);

  // The popover's size and the viewport's decide where it goes.
  useEffect(() => {
    const pop = popRef.current;
    const ro = new ResizeObserver(() => setSize({ w: pop.offsetWidth, h: pop.offsetHeight }));
    ro.observe(pop);
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, []);

  // Focus starts in the popover, and goes back where it was when the tour ends.
  useEffect(() => {
    const before = document.activeElement;
    enter(popRef.current, smooth());
    return () => before?.focus?.({ preventScroll: true });
  }, []);

  function go(to) {
    if (to < 0 || to >= TOUR_STEPS.length) return;
    setChapters(false);
    setIndex(to);
    enter(popRef.current, motion);
    if (listening.current) narrator?.play(TOUR_STEPS[to].id);
    else narrator?.stop();
  }

  function close(finished) {
    narrator?.stop();
    api.saveOnboarding({ tour: { chapter: step.id, finished } }).catch(() => {});
    onClose?.({ finished });
  }

  function replay() {
    listening.current = true;
    if (narrator.currentId === step.id) narrator.replay();
    else narrator.play(step.id);
  }

  function togglePlay() {
    if (hearing) {
      listening.current = false;
      narrator.stop();
    } else {
      listening.current = true;
      narrator.play(step.id);
    }
  }

  // Keys: Esc closes, left/right move, Tab stays in the popover. Captured
  // first so the app's own shortcuts don't also act while the tour is open.
  const onKey = useEffectEvent((e) => {
    const pop = popRef.current;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(false);
      return;
    }
    if (e.key === "Tab" && pop) {
      const items = [...pop.querySelectorAll("button:not([disabled])")];
      if (!items.length) return;
      const at = items.indexOf(document.activeElement);
      const inside = pop.contains(document.activeElement);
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
    }
  });
  useEffect(() => {
    const handler = (e) => onKey(e);
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, []);

  const nubSide = !phone && spot && pos?.side;

  return (
    <>
      {/* Dim everything but the target; clicks pass through (the tour is non-modal). */}
      {spot ? (
        <div
          aria-hidden="true"
          className="fixed z-[60] pointer-events-none rounded-xl"
          style={{
            top: spot.top - PAD,
            left: spot.left - PAD,
            width: spot.width + PAD * 2,
            height: spot.height + PAD * 2,
            boxShadow: "0 0 0 2px #0a0a0d, 0 0 0 4px #a5f3fc, 0 0 0 9999px rgba(10, 10, 13, 0.62)",
            transition: motion ? "top 200ms ease-out, left 200ms ease-out, width 200ms ease-out, height 200ms ease-out" : undefined,
          }}
        />
      ) : (
        found && <div aria-hidden="true" className="fixed inset-0 z-[60] pointer-events-none bg-desk/60" />
      )}

      <div
        ref={popRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={captionId}
        tabIndex={-1}
        className={`fixed z-[61] focus:outline-none ${phone ? "inset-x-4 bottom-4" : "w-80"}`}
        style={phone ? undefined : { top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
      >
        {nubSide && (
          <span
            aria-hidden="true"
            className={`absolute z-10 size-2.5 border-l border-t border-edge ${nubSide === "below" ? "bg-bar" : "bg-win"}`}
            style={NUB[nubSide](pos.nub)}
          />
        )}
        <Window
          title={
            <span id={titleId}>
              tip {index + 1} of {TOUR_STEPS.length}
            </span>
          }
          right={
            <button
              type="button"
              onClick={() => close(false)}
              className="h-7 px-2 -mr-1.5 rounded-md text-zinc-400 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-cyan-200"
            >
              skip tour
            </button>
          }
          bodyClassName="p-4"
        >
          {index === 0 && <p className="mb-2 font-mono text-xs text-zinc-500">voice generated by A.I.</p>}
          <p id={captionId} className="text-sm text-zinc-300">
            {step.text}
          </p>

          <div className="mt-3 flex items-center gap-2">
            {narrator?.enabled && (
              <>
                <button type="button" className={iconBtn} onClick={togglePlay} aria-label={hearing ? "pause the narrator" : "play the narrator"}>
                  {hearing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
                </button>
                <button type="button" className={iconBtn} onClick={replay} aria-label="replay this tip">
                  <RotateCcw className="size-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={iconBtn}
                  onClick={() => narrator.setMuted(!narrator.muted)}
                  aria-pressed={narrator.muted}
                  aria-label="mute the narrator"
                >
                  {narrator.muted ? <VolumeX className="size-4" aria-hidden="true" /> : <Volume2 className="size-4" aria-hidden="true" />}
                </button>
                {narrator.failed && narrator.currentId === step.id && <span className="font-mono text-xs text-zinc-500">captions only</span>}
              </>
            )}
            <button
              type="button"
              className={`${iconBtn} ml-auto`}
              onClick={() => setChapters((v) => !v)}
              aria-expanded={chapters}
              aria-label="chapters"
            >
              <ListOrdered className="size-4" aria-hidden="true" />
            </button>
          </div>

          {chapters && (
            <ol className="mt-3 max-h-48 overflow-y-auto rounded-lg border border-edge bg-panel p-1 font-mono text-xs">
              {TOUR_STEPS.map((s, i) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => go(i)}
                    aria-current={i === index ? "step" : undefined}
                    className={`w-full h-8 px-2 flex items-center gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-cyan-200 ${
                      i === index ? "bg-bar text-zinc-100" : "text-zinc-400 hover:text-zinc-100"
                    }`}
                  >
                    <span className="w-5 text-right text-zinc-600">{i + 1}</span>
                    {LABELS[s.id] ?? s.id}
                  </button>
                </li>
              ))}
            </ol>
          )}

          <div className="mt-4 pt-3 border-t-2 border-dotted border-edge flex items-center gap-1">
            <button type="button" className={textBtn} onClick={() => go(index - 1)} disabled={index === 0}>
              back
            </button>
            <button
              type="button"
              onClick={() => (last ? close(true) : go(index + 1))}
              className="ml-auto h-9 px-4 rounded-xl bg-cyan-200 text-[#062a30] font-display font-bold hover:bg-cyan-100 active:scale-[.97] transition-[background-color,transform] duration-[120ms] focus-visible:outline-2 focus-visible:outline-cyan-200 focus-visible:outline-offset-2"
            >
              {last ? "done" : "next"}
            </button>
          </div>
        </Window>
      </div>
    </>
  );
}
