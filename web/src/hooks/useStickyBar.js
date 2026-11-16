import { useEffect, useRef } from "react";

// The result bar is sticky and its height changes (it wraps on narrow
// screens). Publish that height as --bar-h so the details panel can stick
// right under it and size itself to the rest of the screen.
export function useStickyBar() {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--bar-h", `${el.offsetHeight}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return ref;
}
