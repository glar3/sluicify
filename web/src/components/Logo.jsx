import { Waves } from "lucide-react";

// Placeholder mark until a logo direction is chosen.
export function Logo({ className = "" }) {
  return (
    <span className={`rounded-md bg-cyan-300/10 text-cyan-200 flex items-center justify-center ${className}`} aria-hidden>
      <Waves size={16} />
    </span>
  );
}
