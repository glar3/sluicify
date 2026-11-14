import { Clock, Film, Radar, ShieldCheck } from "lucide-react";
import { hostOf } from "../lib.js";
import { Logo } from "./Logo.jsx";

const EXAMPLES = ["example.com", "bbc.com", "hls-js.netlify.app/demo"];

const FEATURES = [
  [Film, "Preview media", "Play videos, streams and images found on the page."],
  [Radar, "Spot trackers", "See which third parties a site talks to."],
  [ShieldCheck, "Redacted", "Cookies, tokens and auth headers are stripped."],
];

export function EmptyState({ history, onPick, onClearHistory }) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-2xl mx-auto px-4 py-12 sm:py-20 space-y-12">
        <div className="space-y-3">
          <Logo className="size-14 -ml-1 mb-2" />
          <h2 className="font-display text-3xl sm:text-4xl font-semibold text-zinc-100">See everything a page loads.</h2>
          <p className="text-zinc-400 text-sm sm:text-base max-w-lg">
            Paste a URL. Sluicify opens it in a real browser and shows every request it makes: media, APIs,
            trackers and more.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => onPick(ex)}
                className="h-8 px-3 rounded-md border border-border font-mono text-xs text-zinc-400 hover:text-zinc-100 hover:border-zinc-600"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-4">
          {FEATURES.map(([Icon, title, body]) => (
            <div key={title} className="space-y-1.5">
              <Icon size={16} className="text-cyan-200/80" />
              <div className="font-display text-sm text-zinc-200">{title}</div>
              <div className="text-xs text-zinc-500">{body}</div>
            </div>
          ))}
        </div>

        {history.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs text-zinc-500 inline-flex items-center gap-1.5">
                <Clock size={12} /> Recent scans
              </h3>
              <button type="button" onClick={onClearHistory} className="text-[11px] text-zinc-600 hover:text-zinc-300">
                Clear
              </button>
            </div>
            <ul className="rounded-md border border-border divide-y divide-border">
              {history.map((h) => (
                <li key={h.url}>
                  <button
                    type="button"
                    onClick={() => onPick(h.url)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-white/[0.03]"
                  >
                    <span className="font-mono text-xs text-zinc-300 truncate flex-1">{hostOf(h.url) || h.url}</span>
                    <span className="font-mono text-[11px] text-zinc-600 shrink-0">{h.total} req</span>
                    <span className="font-mono text-[11px] text-zinc-600 shrink-0 hidden sm:inline">
                      {new Date(h.at).toLocaleDateString()}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
