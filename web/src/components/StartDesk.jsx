import { Logo } from "./Logo.jsx";
import { UrlForm } from "./UrlForm.jsx";
import { Window } from "./Window.jsx";
import { GradeSticker } from "./GradeSticker.jsx";
import { hostOf, timeAgo } from "../lib.js";

const EXAMPLES = ["cnn.com", "bbc.com", "wikipedia.org"];

// Where recent scans sit around the scan window on wide screens.
const SPOTS = [
  "lg:left-[3%] lg:top-[56%] lg:rotate-[-3deg]",
  "lg:right-[3%] lg:top-[52%] lg:rotate-[2.5deg]",
  "lg:right-[6%] lg:top-[6%] lg:rotate-[3deg]",
  "lg:left-[5%] lg:top-[8%] lg:rotate-[-2deg]",
];

export function StartDesk({ urlRef, input, setInput, onScan, onOpen, history, onClearHistory }) {
  const recent = history.slice(0, SPOTS.length);
  return (
    <div className="relative flex-1 px-4 py-10 lg:py-0 lg:min-h-[640px]">
      <Window
        title="new scan"
        className="relative z-10 mx-auto max-w-3xl lg:absolute lg:left-1/2 lg:top-[18%] lg:-translate-x-1/2 lg:w-[760px]"
        bodyClassName="p-6 sm:p-9 flex flex-col sm:flex-row items-center gap-6 sm:gap-8"
      >
        <Logo className="size-24 sm:size-28 shrink-0" />
        <div className="w-full">
          <h1 className="font-display text-3xl sm:text-[34px] leading-tight font-bold tracking-tight text-center sm:text-left">
            Give me a link.
            <br />
            I&apos;ll find who&apos;s watching.
          </h1>
          <div className="mt-6">
            <UrlForm ref={urlRef} big value={input} onChange={setInput} onSubmit={onScan} label="Go look" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2 justify-center sm:justify-start">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => onScan(ex)}
                className="h-7 px-2.5 rounded-md border border-edge font-mono text-xs text-zinc-400 hover:text-zinc-100 hover:border-zinc-600"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      </Window>

      {recent.length > 0 && (
        <div className="mt-10 lg:mt-0">
          <div className="flex items-center justify-between mb-3 lg:hidden">
            <h2 className="font-mono text-xs text-zinc-500">recent</h2>
            <button type="button" onClick={onClearHistory} className="text-xs text-zinc-500 hover:text-zinc-200">
              clear
            </button>
          </div>
          <ul className="flex gap-5 overflow-x-auto pb-6 -mx-4 px-4 lg:block lg:overflow-visible lg:m-0 lg:p-0">
            {recent.map((h, i) => (
              <li key={h.url} className={`relative shrink-0 w-64 lg:absolute lg:w-[300px] xl:w-[340px] ${SPOTS[i]}`}>
                <button type="button" onClick={() => onOpen(h.url)} className="block w-full text-left group" title={`Open ${h.url}`}>
                  <Window title={hostOf(h.url) || h.url} right={timeAgo(new Date(h.at).toISOString())} className="group-hover:border-zinc-600 transition-colors">
                    {h.thumb ? (
                      <img src={h.thumb} alt="" className="block w-full aspect-video object-cover object-top opacity-90" />
                    ) : (
                      <div className="aspect-video grid place-items-center font-mono text-xs text-zinc-500">{h.total} requests</div>
                    )}
                  </Window>
                </button>
                {h.grade && (
                  <GradeSticker
                    grade={h.grade}
                    trackers={h.trackers}
                    tilt={i % 2 ? 7 : -8}
                    animate={false}
                    className="absolute -top-8 -right-5 w-24 h-24 lg:w-32 lg:h-32 pointer-events-none"
                  />
                )}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onClearHistory}
            className="hidden lg:block absolute bottom-4 left-1/2 -translate-x-1/2 font-mono text-xs text-zinc-600 hover:text-zinc-300"
          >
            clear recent scans
          </button>
        </div>
      )}
    </div>
  );
}
