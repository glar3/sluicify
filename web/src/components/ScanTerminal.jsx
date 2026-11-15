import { useEffect, useState } from "react";
import { Logo } from "./Logo.jsx";
import { Window } from "./Window.jsx";

// While a scan runs. The server doesn't stream progress yet, so steps are
// revealed on a timer; the elapsed counter is real.
const STEPS = [
  [0, "checking the address"],
  [800, "opening a browser"],
  [2000, "loading the page"],
  [5000, "waiting for late requests"],
  [10000, "naming the trackers"],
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
    <Window
      title={`curious → ${url}`}
      right={<span className="tabular-nums">{(elapsed / 1000).toFixed(1)}s</span>}
      className="w-full max-w-md"
      bodyClassName="p-6 flex items-center gap-6"
    >
      <Logo busy className="size-16 shrink-0" />
      <ol className="font-mono text-[13px] space-y-1.5" role="status" aria-live="polite">
        {shown.map(([, line], i) => {
          const current = i === shown.length - 1;
          return (
            <li key={line} className={current ? "text-cyan-200" : "text-zinc-500"}>
              {current ? "›" : "✓"} {line}
              {current && <span className="animate-pulse">…</span>}
            </li>
          );
        })}
      </ol>
    </Window>
  );
}
