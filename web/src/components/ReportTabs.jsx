import { useEffect, useRef, useState } from "react";

// The report's view tabs (Verdict, Requests, Media, Cookies). Every label and count is drawn exactly
// once, as a real tab button, with one active treatment: ink text and an accent underline. (Glisse's
// TabBar draws each label three times for its lens effect; on phones that showed as doubled counts.)
// The row shares the width, never squeezes a label, and only if the tabs truly cannot fit does the
// row itself scroll, with faded edges and the active tab kept in view. The page never scrolls sideways.
// items: [{ value, label, count? }]
export function ReportTabs({ items, value, onValueChange, "aria-label": label }) {
  const list = useRef(null);
  const [edge, setEdge] = useState({ left: false, right: false });

  useEffect(() => {
    const el = list.current;
    const measure = () => setEdge({ left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const tab of el.children) ro.observe(tab); // a count growing a digit changes the row's width
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, []);

  // Keep the active tab visible inside the row (only the row scrolls, never the page).
  useEffect(() => {
    const el = list.current;
    const tab = el.querySelector(`[data-value="${value}"]`);
    if (!tab || el.scrollWidth <= el.clientWidth) return;
    el.scrollTo({ left: tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [value]);

  function onKeyDown(e) {
    const i = items.findIndex((t) => t.value === value);
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const target = items[(next + items.length) % items.length];
    onValueChange(target.value);
    list.current.querySelector(`[data-value="${target.value}"]`)?.focus();
  }

  const fade = edge.left || edge.right ? `linear-gradient(to right, ${edge.left ? "transparent" : "#000"}, #000 20px, #000 calc(100% - 20px), ${edge.right ? "transparent" : "#000"})` : undefined;

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{ maskImage: fade, WebkitMaskImage: fade }}
      className="flex w-full min-w-0 overflow-x-auto [scrollbar-width:none] sm:w-auto sm:justify-center [&::-webkit-scrollbar]:hidden"
    >
      {items.map((t) => {
        const on = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            data-value={t.value}
            data-tour={`tab-${t.value}`}
            onClick={() => onValueChange(t.value)}
            className={`relative flex min-h-11 shrink-0 grow basis-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-1.5 text-sm font-medium transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus sm:grow-0 sm:px-4 ${
              on ? "text-ink after:absolute after:inset-x-1.5 after:bottom-1 after:h-0.5 after:rounded-full after:bg-accent sm:after:inset-x-4" : "text-muted hover:text-ink"
            }`}
          >
            {t.label}
            {t.count != null && <span className="font-mono text-xs tabular-nums text-faint">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
