import { useEffect, useRef } from "react";

// The grade marks: one calm, upright rounded badge for every grade, flat fill from
// the grade's semantic token. The letter is drawn as part of Curious's face
// (eyes and a mouth in the letter's counters). A 2px surface gap and a hairline
// ring keep the cut line visible on white and on dark.

const LABELS = {
  A: "Clean",
  B: "Light tracking",
  C: "Some tracking",
  D: "Heavy tracking",
  F: "Very heavy tracking",
};

// Grade -> semantic token (A clean = success, B = accent, C = warning, D and F = danger).
const TOKEN = { A: "success", B: "accent", C: "warning", D: "danger", F: "danger" };

const INK = "rgb(var(--c-accent-fg))";
const mono = { fontFamily: "JetBrains Mono, monospace", fontWeight: 700 };
const stroke = { fill: "none", stroke: INK, strokeLinecap: "round", strokeLinejoin: "round" };

// Each face is a letter drawn as strokes, plus eyes and a mouth. Expression varies by grade.
const FACES = {
  A: (
    <>
      <path d="M72 150 L110 58 L148 150" {...stroke} strokeWidth="13" />
      <path d="M88 121 C99 136 121 136 132 121" {...stroke} strokeWidth="9" />
      <circle cx="102" cy="104" r="5" fill={INK} />
      <circle cx="118" cy="104" r="5" fill={INK} />
    </>
  ),
  B: (
    <>
      <g {...stroke} strokeWidth="12">
        <path d="M86 58 V142" />
        <path d="M86 58 H106 C130 58 130 98 106 98 H86" />
        <path d="M86 98 H112 C138 98 138 142 112 142 H86" />
      </g>
      <circle cx="109" cy="78" r="5" fill={INK} />
      <circle cx="114" cy="120" r="5" fill={INK} />
    </>
  ),
  C: (
    <>
      <path d="M130 80 A36 36 0 1 0 130 140" {...stroke} strokeWidth="13" />
      <circle cx="96" cy="102" r="4.5" fill={INK} />
      <circle cx="112" cy="102" r="4.5" fill={INK} />
      <path d="M95 120 H113" {...stroke} strokeWidth="5" />
    </>
  ),
  D: (
    <>
      <path d="M84 60 V148 H102 C148 148 148 60 102 60 Z" {...stroke} strokeWidth="12" />
      <path d="M97 98 L107 102" {...stroke} strokeWidth="4" />
      <path d="M125 102 L115 98" {...stroke} strokeWidth="4" />
      <circle cx="104" cy="110" r="4" fill={INK} />
      <circle cx="119" cy="110" r="4" fill={INK} />
      <path d="M103 129 Q111 122 119 129" {...stroke} strokeWidth="4.5" />
    </>
  ),
  F: (
    <>
      <g {...stroke} strokeWidth="14">
        <path d="M70 152 V60 H140" />
        <path d="M70 100 H116" />
      </g>
      <path d="M96 78 L106 82 M124 82 L114 78" {...stroke} strokeWidth="4" />
      <circle cx="102" cy="88" r="3.5" fill={INK} />
      <circle cx="118" cy="88" r="3.5" fill={INK} />
      <path d="M92 134 Q108 122 124 134" {...stroke} strokeWidth="5" />
    </>
  ),
};

/**
 * <GradeSticker grade="F" trackers={47} />. Upright and still: `tilt` is accepted
 * for older callers and ignored. `animate` plays one 200ms fade-in when it first
 * appears (skipped under reduced motion).
 */
export function GradeSticker({ grade, animate = true, trackers = 0, className = "" }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "on") return;
    ref.current?.animate({ opacity: [0, 1] }, { duration: 200, easing: "cubic-bezier(.2,0,0,1)" });
  }, [animate]);
  const fill = `rgb(var(--c-${TOKEN[grade] ?? TOKEN.C}))`;
  const text = trackers > 0 ? `${trackers} WATCHING` : "NOBODY WATCHING";
  return (
    <div ref={ref} className={className}>
      <svg viewBox="0 0 220 220" role="img" className="size-full overflow-visible" aria-label={`Grade ${grade}: ${LABELS[grade] ?? ""}, ${text.toLowerCase()}`}>
        <rect x="8" y="8" width="204" height="204" rx="60" fill="rgb(var(--c-surface))" stroke="rgb(var(--c-strong))" strokeWidth="2" />
        <rect x="14" y="14" width="192" height="192" rx="54" fill={fill} />
        <rect x="15.5" y="15.5" width="189" height="189" rx="52.5" fill="none" stroke="white" strokeOpacity=".3" strokeWidth="3" />
        {FACES[grade] ?? FACES.C}
        <text x="110" y="186" textAnchor="middle" style={mono} fontSize="15" letterSpacing="1.2" fill={INK}>
          {text}
        </text>
      </svg>
    </div>
  );
}

const TONE = {
  A: "border-success text-success",
  B: "border-accent text-accent",
  C: "border-warning text-warning",
  D: "border-danger text-danger",
  F: "border-danger text-danger",
};

// Small grade for lists and the start page: a flat mono tile with a 2px semantic
// left edge. `size` is the tile's size class. The word comes from sr-only text so
// colour is never the only signal.
export function GradeTile({ grade, className = "", size = "size-10 text-xl font-bold" }) {
  return (
    <span className={`inline-grid shrink-0 place-items-center rounded-md border-l-2 bg-raised font-mono ${size} ${TONE[grade] ?? "border-strong text-muted"} ${className}`}>
      <span className="sr-only">{grade ? `Grade ${grade}` : "Not graded"}</span>
      <span aria-hidden>{grade || "?"}</span>
    </span>
  );
}

export const GRADE_LABELS = LABELS;
