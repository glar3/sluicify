import { useEffect, useState } from "react";
import { Logo } from "./Logo.jsx";

// Rough timeline of a scan. The server doesn't stream progress, so lines are
// revealed on a timer; the elapsed counter is real.
const STEPS = [
  [0, "validating URL + SSRF checks"],
  [800, "launching headless Chromium"],
  [2000, "loading page"],
  [5000, "waiting for late requests"],
  [10000, "categorising + redacting"],
];

export function ScanTerminal({ url }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - start), 100);
    return () => clearInterval(id);
  }, []);

  const shown = STEPS.filter(([at]) => elapsed >= at);

  return (
    <div className="w-full max-w-md flex flex-col items-center gap-6">
      <Logo busy className="size-16" />
      <div className="w-full font-mono text-xs p-4 border border-border rounded-md bg-panel" role="status" aria-live="polite">
        <div className="flex justify-between text-zinc-500 mb-3">
          <span className="truncate">scan {url}</span>
          <span className="tabular-nums shrink-0 ml-3">{(elapsed / 1000).toFixed(1)}s</span>
        </div>
        <div className="space-y-1.5">
          {shown.map(([, line], i) => {
            const current = i === shown.length - 1;
            return (
              <div key={line} className={current ? "text-cyan-200" : "text-zinc-500"}>
                {current ? "›" : "✓"} {line}
                {current && <span className="animate-pulse">…</span>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
