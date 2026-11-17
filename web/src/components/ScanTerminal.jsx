import { useEffect, useState } from "react";
import { Button } from "glisse";
import { Logo } from "./Logo.jsx";

// While a scan runs. The server doesn't stream progress yet, so steps are
// revealed on a timer; the elapsed counter is real.
// A code block: dark in both themes (fixed black plus white alphas, no theme tokens).
const STEPS = [
  [0, "Checking the address"],
  [800, "Opening a browser"],
  [2000, "Loading the page"],
  [5000, "Giving slow scripts a moment"],
  [10000, "Naming the trackers"],
];

export function ScanTerminal({ url, onCancel }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - start), 100);
    return () => clearInterval(id);
  }, []);

  const shown = STEPS.filter(([at]) => elapsed >= at);

  return (
    <section className="w-full max-w-md overflow-hidden rounded-xl border border-white/10 bg-black">
      <div className="flex h-9 items-center gap-2 border-b border-white/10 px-3 font-mono text-[12.5px] text-white/60">
        <span className="truncate">{url}</span>
        <span className="ml-auto shrink-0 tabular-nums">{(elapsed / 1000).toFixed(1)}s</span>
      </div>
      <div className="flex items-center gap-6 p-6">
        <Logo busy className="size-14 shrink-0 !text-white" />
        <ol className="space-y-2 font-mono text-[13px]" role="status" aria-live="polite">
          {shown.map(([, line], i) => {
            const current = i === shown.length - 1;
            return (
              <li key={line} className={current ? "text-white" : "text-white/60"}>
                {current ? "›" : "✓"} {line}
                {current && "…"}
              </li>
            );
          })}
        </ol>
      </div>
      {onCancel && (
        <div className="border-t border-white/10 px-6 py-3">
          <Button onClick={onCancel}>Cancel</Button>
        </div>
      )}
    </section>
  );
}
