import { useRef, useState } from "react";

const MIN = 320;
const MAX = 760;
const KEY = "sluicify:panel-width";
const clamp = (n) => Math.min(MAX, Math.max(MIN, Math.round(n)));
const stored = () => {
  try {
    return clamp(Number(localStorage.getItem(KEY)) || 420);
  } catch {
    return 420;
  }
};

// The details column on wide screens. It only exists while something is selected, so with no
// selection the list or gallery has the whole width. A drag handle on its left edge (also
// operable with the arrow keys) sets the width, within limits, and the choice is remembered.
export function DetailPanel({ children, label = "Request details" }) {
  const [width, setWidth] = useState(stored);
  const drag = useRef(null);

  const apply = (next) => {
    const w = clamp(next);
    setWidth(w);
    try {
      localStorage.setItem(KEY, String(w));
    } catch {
      // private mode: the width lasts until reload
    }
  };

  return (
    <aside
      data-tour="detail-panel"
      aria-label={label}
      style={{ width }}
      className="relative hidden shrink-0 overflow-y-auto border-l border-border bg-surface p-6 lg:sticky lg:top-[calc(var(--bar-h,4.5rem)+var(--filter-h,0px))] lg:z-10 lg:block lg:max-h-[calc(100dvh-var(--bar-h,4.5rem)-var(--filter-h,0px))]"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the details panel"
        aria-valuemin={MIN}
        aria-valuemax={MAX}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, width };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => drag.current && apply(drag.current.width + (drag.current.x - e.clientX))}
        onPointerUp={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") apply(width + 24);
          else if (e.key === "ArrowRight") apply(width - 24);
          else return;
          e.preventDefault();
        }}
        className="absolute inset-y-0 left-0 z-10 w-2 -translate-x-1 cursor-col-resize touch-none hover:bg-accent/30 focus-visible:bg-accent/30"
      />
      {children}
    </aside>
  );
}
