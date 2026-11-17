import { useSyncExternalStore } from "react";

// Theme preference: "light" | "dark" | "system". Stored per device. The inline script in
// index.html applies it before first paint; this keeps it in step afterwards.
const KEY = "sluicify-theme";
const listeners = new Set();
const mq = window.matchMedia("(prefers-color-scheme: light)");

const read = () => {
  try {
    return localStorage.getItem(KEY) || "system";
  } catch {
    return "system";
  }
};
let pref = read();

const resolve = (p) => (p === "dark" || (p !== "light" && !mq.matches) ? "dark" : "light");

function apply() {
  const theme = resolve(pref);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#070b0c" : "#f5f7f8");
  listeners.forEach((l) => l());
}

mq.addEventListener("change", () => pref === "system" && apply());
apply(); // also at load, in case the head script did not run

export function setTheme(next) {
  pref = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* private mode: the choice lasts until reload */
  }
  apply();
}

const subscribe = (l) => (listeners.add(l), () => listeners.delete(l));
// Snapshot is "pref|resolved" so a system change re-renders subscribers.
const snapshot = () => `${pref}|${resolve(pref)}`;

export function useTheme() {
  const [p, theme] = useSyncExternalStore(subscribe, snapshot).split("|");
  return { pref: p, theme, setTheme };
}
