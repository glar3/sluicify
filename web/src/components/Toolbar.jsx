import { Check, Download, LayoutGrid, Link2, List, RotateCw, Search, X } from "lucide-react";
import { GROUPS } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";

export function SummaryBar({ data, host, onRescan, onExport }) {
  const { copied, copy } = useCopy();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 border-b border-border">
      <div className="min-w-0">
        <div className="font-display text-sm text-zinc-100 truncate">{host}</div>
        <div className="font-mono text-[11px] text-zinc-500">
          {data.total} requests · {new Date(data.scannedAt).toLocaleTimeString()}
        </div>
      </div>
      <div className="flex gap-2 ml-auto">
        <IconButton onClick={onRescan} icon={RotateCw} label="Rescan" />
        <IconButton
          onClick={() => copy(window.location.href, "link")}
          icon={copied === "link" ? Check : Link2}
          label={copied === "link" ? "Copied" : "Copy link"}
        />
        <IconButton onClick={onExport} icon={Download} label="Export JSON" />
      </div>
    </div>
  );
}

export function Toolbar({ counts, group, setGroup, query, setQuery, searchRef, thirdOnly, setThirdOnly, view, setView }) {
  return (
    <div className="border-b border-border px-4 py-2 space-y-2">
      <div className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-0.5" role="group" aria-label="Request type">
        {GROUPS.map(({ key, label, icon: Icon }) => {
          const n = counts[key] ?? 0;
          if (key !== "all" && n === 0) return null;
          const active = group === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => setGroup(key)}
              className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs transition-colors
                ${active ? "bg-zinc-100 text-canvas" : "text-zinc-400 hover:text-zinc-100 hover:bg-white/5"}`}
            >
              <Icon size={13} aria-hidden />
              {label}
              <span className={`font-mono text-[10px] tabular-nums text-zinc-500`}>{n}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <label className="relative flex-1 min-w-0">
          <span className="sr-only">Filter requests</span>
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by URL or type   ( / )"
            className="w-full h-9 pl-9 pr-8 bg-panel border border-border rounded-md font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-500 hover:text-zinc-200"
            >
              <X size={13} />
            </button>
          )}
        </label>

        <label className="shrink-0 inline-flex items-center gap-2 h-9 px-3 rounded-md border border-border text-xs text-zinc-400 cursor-pointer select-none hover:text-zinc-200">
          <input type="checkbox" checked={thirdOnly} onChange={(e) => setThirdOnly(e.target.checked)} className="accent-amber-300" />
          <span className="hidden sm:inline">3rd party only</span>
          <span className="sm:hidden">3rd</span>
        </label>

        <div className="shrink-0 flex rounded-md border border-border overflow-hidden" role="group" aria-label="View">
          <ViewButton active={view === "list"} onClick={() => setView("list")} icon={List} label="List view" />
          <ViewButton active={view === "grid"} onClick={() => setView("grid")} icon={LayoutGrid} label="Gallery view" />
        </div>
      </div>
    </div>
  );
}

function ViewButton({ active, onClick, icon: Icon, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`h-9 w-9 flex items-center justify-center ${active ? "bg-white/10 text-zinc-100" : "text-zinc-500 hover:text-zinc-200"}`}
    >
      <Icon size={15} />
    </button>
  );
}

function IconButton({ onClick, icon: Icon, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-border text-xs text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
    >
      <Icon size={13} aria-hidden />
      <span className="hidden sm:inline">{label}</span>
      <span className="sr-only sm:hidden">{label}</span>
    </button>
  );
}
