import { Button } from "glisse";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "../hooks/useTheme.js";

// Menubar toggle: flips between light and dark. "Follow device" lives in Settings.
export function ThemeToggle({ className = "" }) {
  const { theme, setTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <Button
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={className}
      icon={<Icon className="size-4" aria-hidden="true" />}
    />
  );
}
