import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "glisse";
import { placeMenu } from "./menuPlacement.js";

// The one action menu for the whole site (rows, report options, account). It uses Glisse's menu look
// (the same lg-* classes) but renders in a portal on <body>, or inside the dialog that holds its
// trigger, so no list, card, sticky bar or overflow container can clip or cover it. Position is fixed
// and computed from the trigger: below it, flipped above when that has more room, kept inside the
// visible area, and capped in height with its own scroll so the last item is always reachable.
// z-index 45 sits over sticky bars (20 to 30) and the floating Scan button (40), under dialogs (50).

const Dots = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
    <circle cx="3" cy="8" r="1.4" />
    <circle cx="8" cy="8" r="1.4" />
    <circle cx="13" cy="8" r="1.4" />
  </svg>
);

const enabled = (card) => [...card.querySelectorAll('[role="menuitem"]:not(:disabled)')];

// items: { label, icon?, disabled?, destructive?, onSelect } or "separator".
export function ActionMenu({ items, "aria-label": label, icon, align = "end" }) {
  const [host, setHost] = useState(null); // where the open menu is rendered
  const trigger = useRef(null);
  const card = useRef(null);
  const body = useRef(null);
  const open = host !== null;

  const close = useCallback((refocus) => {
    setHost(null);
    if (refocus) trigger.current?.focus();
  }, []);

  const place = useCallback(() => {
    const t = trigger.current;
    const c = card.current;
    const b = body.current;
    if (!t || !c || !b) return;
    const r = t.getBoundingClientRect();
    const vv = window.visualViewport;
    const view = vv
      ? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height }
      : { left: 0, top: 0, width: document.documentElement.clientWidth, height: window.innerHeight };
    // The trigger scrolled out of sight: nothing to anchor to.
    if (r.bottom < view.top || r.top > view.top + view.height) return close(false);
    c.style.width = "";
    b.style.maxHeight = "";
    const size = { width: c.offsetWidth, height: b.offsetHeight };
    const p = placeMenu({ trigger: r, view, size, align });
    Object.assign(c.style, { position: "fixed", right: "auto", width: `${p.width}px`, left: `${p.left}px`, top: `${p.top}px` });
    b.style.maxHeight = `${p.height}px`;
    b.style.overflowY = p.scrolls ? "auto" : "visible";
    // A transformed ancestor (a dialog) makes "fixed" relative to itself: correct by what we measure.
    const a = c.getBoundingClientRect();
    if (Math.abs(a.left - p.left) > 0.5) c.style.left = `${p.left - (a.left - p.left)}px`;
    if (Math.abs(a.top - p.top) > 0.5) c.style.top = `${p.top - (a.top - p.top)}px`;
  }, [align, close]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    enabled(card.current)[0]?.focus({ preventScroll: true });
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const vv = window.visualViewport;
    const raf = requestAnimationFrame(place); // once more after fonts and layout settle
    const away = (e) => !card.current?.contains(e.target) && !trigger.current?.contains(e.target) && close(false);
    const esc = (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // closes this menu only, not a dialog behind it
      close(true);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", esc, true);
    window.addEventListener("resize", place);
    // Scrolling the page or any container moves the trigger; scrolling inside the menu does not.
    const onScroll = (e) => !card.current?.contains(e.target) && place();
    window.addEventListener("scroll", onScroll, true);
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", esc, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
    };
  }, [open, place, close]);

  const toggle = () => (open ? close(false) : setHost(trigger.current?.closest('[role="dialog"]') ?? document.body));

  function choose(item) {
    close(true);
    item.onSelect?.();
  }

  function onKeyDown(e) {
    const list = enabled(card.current);
    const i = list.indexOf(document.activeElement);
    const go = { ArrowDown: list[(i + 1) % list.length], ArrowUp: list[(i - 1 + list.length) % list.length], Home: list[0], End: list[list.length - 1] }[e.key];
    if (go) {
      e.preventDefault();
      go.focus();
    } else if (e.key === "Tab") {
      e.preventDefault();
      close(true);
    }
  }

  return (
    <div className="lg-menu">
      <Button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        icon={icon ?? <Dots />}
        onClick={toggle}
        onKeyDown={(e) => {
          if (open || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          toggle();
        }}
      />
      {open &&
        createPortal(
          <div ref={card} role="menu" aria-label={label} className="lg-menu-card" data-align={align} style={{ zIndex: 45, touchAction: "auto" }} onKeyDown={onKeyDown}>
            <span className="lg-menu-surface" aria-hidden="true" />
            <div ref={body} role="none" className="lg-menu-content" style={{ overscrollBehavior: "contain" }}>
              {items.map((item, i) =>
                item === "separator" ? (
                  <div key={`sep-${i}`} role="separator" className="lg-menu-separator" />
                ) : (
                  <button
                    key={item.label}
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    className="lg-menu-item [@media(pointer:coarse)]:min-h-11"
                    data-destructive={item.destructive ? "" : undefined}
                    disabled={item.disabled}
                    onClick={() => choose(item)}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                ),
              )}
            </div>
          </div>,
          host,
        )}
    </div>
  );
}
