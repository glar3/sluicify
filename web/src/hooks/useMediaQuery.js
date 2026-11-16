import { useSyncExternalStore } from "react";

// True while the media query matches (e.g. "(min-width: 1024px)").
export function useMediaQuery(query) {
  const mq = window.matchMedia(query);
  return useSyncExternalStore(
    (cb) => (mq.addEventListener("change", cb), () => mq.removeEventListener("change", cb)),
    () => mq.matches,
  );
}
