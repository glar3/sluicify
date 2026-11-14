import { useEffect, useRef, useState } from "react";
import { AudioLines, Film, ImageOff, Play, Radio } from "lucide-react";
import { GROUP_BY_KEY, formatBytes, isProblem, previewKind, statusTone } from "../lib.js";
import { explainStatus } from "../glossary.js";

function splitUrl(url) {
  try {
    const u = new URL(url);
    return { host: u.host, rest: u.pathname + u.search };
  } catch {
    return { host: "", rest: url };
  }
}

export function RequestList({ entries, activeId, onSelect }) {
  return (
    <ul className="divide-y divide-border/60">
      {entries.map((entry) => (
        <Row key={entry.id} entry={entry} active={entry.id === activeId} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function Row({ entry, active, onSelect }) {
  const ref = useRef(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const Icon = GROUP_BY_KEY[entry.group]?.icon;
  const { host, rest } = splitUrl(entry.url);

  return (
    <li ref={ref}>
      <button
        type="button"
        onClick={() => onSelect(entry.id)}
        aria-current={active || undefined}
        className={`w-full text-left flex items-center gap-3 px-4 py-2 border-l-2 transition-colors
          ${active ? "bg-white/[0.04] border-cyan-300" : "border-transparent hover:bg-white/[0.02]"}`}
      >
        {Icon && <Icon size={14} className="shrink-0 text-zinc-500" aria-hidden />}
        <span
          title={explainStatus(entry)}
          className={`shrink-0 w-14 text-center font-mono text-[10px] py-0.5 rounded ${
            entry.blocked || (entry.status == null && isProblem(entry)) ? "text-rose-300 bg-rose-400/10" : statusTone(entry.status)
          }`}
        >
          {entry.blocked ? "blocked" : entry.status ?? (entry.error ? (isProblem(entry) ? "failed" : "cancel") : "—")}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs">
          <span className={active ? "text-zinc-100" : "text-zinc-300"}>{host}</span>
          <span className="text-zinc-500">{rest}</span>
        </span>
        {entry.tracker && (
          <span
            title={entry.trackerCategory ? `${entry.tracker} · ${entry.trackerCategory}` : entry.tracker}
            className="shrink-0 hidden md:inline text-[10px] text-amber-200/80 bg-amber-400/10 rounded px-1.5 py-0.5 max-w-36 truncate"
          >
            {entry.tracker}
          </span>
        )}
        {previewKind(entry) && previewKind(entry) !== "dash" && (
          <Play size={11} className="shrink-0 text-cyan-300/80" aria-label="Can preview" />
        )}
        {entry.thirdParty && (
          <span className="shrink-0 size-1.5 rounded-full bg-amber-300/70" title="Third party: a different domain from the page you scanned" />
        )}
        <span className="shrink-0 w-14 text-right font-mono text-[10px] text-zinc-600 tabular-nums hidden sm:block">
          {entry.size == null ? "" : formatBytes(entry.size)}
        </span>
      </button>
    </li>
  );
}

export function Gallery({ entries, activeId, onSelect }) {
  const items = entries.filter((e) => previewKind(e));
  if (items.length === 0) {
    return <div className="p-10 text-center text-sm text-zinc-600">Nothing previewable in this view.</div>;
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3 p-4">
      {items.map((entry) => (
        <Tile key={entry.id} entry={entry} active={entry.id === activeId} onSelect={onSelect} />
      ))}
    </div>
  );
}

const MEDIA_ICONS = { video: Film, hls: Radio, dash: Radio, audio: AudioLines };

function Tile({ entry, active, onSelect }) {
  const [broken, setBroken] = useState(false);
  const kind = previewKind(entry);
  const Icon = MEDIA_ICONS[kind];
  const name = splitUrl(entry.url).rest.split("/").pop()?.split("?")[0] || splitUrl(entry.url).host;

  return (
    <button
      type="button"
      onClick={() => onSelect(entry.id)}
      className={`group text-left rounded-md border overflow-hidden bg-panel transition-colors
        ${active ? "border-cyan-300" : "border-border hover:border-zinc-600"}`}
    >
      <div className="checker aspect-square flex items-center justify-center overflow-hidden">
        {kind === "image" && !broken ? (
          <img
            src={entry.url}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            className="max-w-full max-h-full object-contain"
          />
        ) : kind === "image" ? (
          <ImageOff size={22} className="text-zinc-600" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-cyan-200/80">
            <Icon size={26} />
            <span className="font-mono text-[10px] uppercase">{kind}</span>
          </div>
        )}
      </div>
      <div className="px-2 py-1.5 font-mono text-[10px] text-zinc-400 truncate">{name}</div>
    </button>
  );
}
