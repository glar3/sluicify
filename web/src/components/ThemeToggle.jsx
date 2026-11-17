import { Moon, Sun } from "lucide-react";
import { useTheme } from "../hooks/useTheme.js";

// Menubar toggle: flips between light and dark. "Follow device" lives in Settings.
export function ThemeToggle({ className = "" }) {
  const { theme, setTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={`size-11 sm:size-9 inline-flex items-center justify-center rounded-md text-muted hover:text-ink hover:bg-wash/5 transition-colors duration-150 ease-sluice ${className}`}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}
