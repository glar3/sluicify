import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ClipboardList,
  Download,
  Globe,
  Keyboard,
  LayoutGrid,
  Link2,
  List,
  RotateCw,
  Search,
  Share2,
  X,
} from "lucide-react";
import { GROUPS, SORTS, formatDate, timeAgo, timeLeft } from "../lib.js";
import { GROUP_HELP } from "../glossary.js";
import { useCopy } from "../hooks/useCopy.js";
import { useStickyBar } from "../hooks/useStickyBar.js";

export const TABS = [
  ["verdict", "Verdict"],
  ["requests", "Requests"],
  ["media", "Media"],
  ["cookies", "Cookies"],
];

// Under the header on every result: which page, when it was captured and
// whether that's a saved copy, the four views, and actions.
// source: "scan" (just asked the server), "saved" (reopened from the
// account), "local" (this device's copy), "offline" (device copy, server
// unreachable).
function statusLine(data, source, signedIn, now) {
  const ago = timeAgo(data.scannedAt);
  if (source === "offline") return [`offline copy · captured ${ago}`];
  if (data.saved) {
    const fresh = now < data.freshUntil;
    return [
      `captured ${ago}`,
      data.cached ? "reused" : fresh ? "fresh" : "stale",
      `deleted ${timeLeft(data.expiresAt)}`,
    ];
  }
  if (source === "local") return [`saved on this device · scanned ${ago}`];
  if (data.notSaved === "full") return [`scanned ${ago}`, "not saved: history full"];
  if (data.notSaved) return [`scanned ${ago}`, "not saved"];
  return [`scanned ${ago}`, ...(signedIn ? [] : ["not saved"])];
}

export function ResultBar({ data, host, tab, setTab, tabCounts, source, signedIn, onRescan, onShare, onExport }) {
  const { copied, copy } = useCopy();
  const barRef = useStickyBar();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000); // keep "x min ago" fresh
    return () => clearInterval(id);
  }, []);

  const copyOfSomething = source !== "scan" || data.cached || (data.saved && now >= data.freshUntil);
  // Parts of the address were hidden for privacy, so it can't be scanned as-is.
  const redacted = /%5Bredacted%5D|\[redacted\]/.test(data.url ?? "");
  return (
    <div ref={barRef} className="sticky top-0 z-20 flex flex-wrap items-end gap-x-6 gap-y-2 px-4 sm:px-8 pt-3 border-b border-edge bg-desk/90 backdrop-blur">
      <div className="min-w-0 pb-2.5">
        <div className="font-display text-base text-zinc-100 truncate">{host}</div>
        <div data-tour="result-status" className="font-mono text-[11px] text-zinc-500" title={`Captured ${formatDate(Date.parse(data.scannedAt))}${data.expiresAt ? `, deleted ${formatDate(data.expiresAt)}` : ""}`}>
          {statusLine(data, source, signedIn, now).join(" · ")}
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto -mb-px order-last w-full sm:order-none sm:w-auto" aria-label="Result views">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            data-tour={`tab-${key}`}
            onClick={() => setTab(key)}
            aria-current={tab === key ? "page" : undefined}
            className={`shrink-0 px-3.5 py-2.5 font-display text-sm font-semibold border-b-2 transition-colors
              ${tab === key ? "text-zinc-50 border-cyan-200" : "text-zinc-500 border-transparent hover:text-zinc-200"}`}
          >
            {label}
            {tabCounts[key] != null && <span className="ml-1.5 font-mono text-[11px] text-zinc-500">{tabCounts[key]}</span>}
          </button>
        ))}
      </nav>
      <div className="flex gap-1.5 ml-auto pb-2">
        {redacted ? (
          <span title="Part of this address was hidden for privacy. Paste the full address above to scan it again." className="inline-flex items-center h-8 px-2 text-[11px] text-zinc-500">
            paste the full address to rescan
          </span>
        ) : copyOfSomething ? (
          <button
            type="button"
            onClick={onRescan}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-cyan-200/40 text-xs font-semibold text-cyan-100 hover:bg-cyan-200/10"
          >
            <RotateCw size={13} aria-hidden /> Scan fresh
          </button>
        ) : (
          <IconButton onClick={onRescan} icon={RotateCw} label="Rescan" />
        )}
        {onShare && (
          <button
            type="button"
            data-tour="share-button"
            onClick={onShare}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-edge text-xs font-semibold text-zinc-200 hover:bg-white/5"
          >
            <Share2 size={13} aria-hidden /> Share
          </button>
        )}
        {!signedIn && (
          <IconButton
            onClick={() => copy(window.location.href, "link")}
            icon={copied === "link" ? Check : Link2}
            label={copied === "link" ? "Copied" : "Copy link"}
          />
        )}
        <IconButton onClick={onExport} icon={Download} label="Export JSON" />
      </div>
    </div>
  );
}

export function Toolbar({ counts, filters, setFilter, visible, searchRef }) {
  const { group, query, thirdOnly, view, sort, domain, problemsOnly } = filters;
  const { copied, copy } = useCopy();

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
              title={GROUP_HELP[key]}
              onClick={() => setFilter({ group: key })}
              className={`shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs transition-colors
                ${active ? "bg-zinc-100 text-canvas" : "text-zinc-400 hover:text-zinc-100 hover:bg-white/5"}`}
            >
              <Icon size={13} aria-hidden />
              {label}
              <span className="font-mono text-[10px] tabular-nums text-zinc-500">{n}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-48">
          <span className="sr-only">Filter requests</span>
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setFilter({ query: e.target.value })}
            placeholder="Filter by URL or type   ( / )"
            className="w-full h-9 pl-9 pr-8 bg-panel border border-border rounded-md font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setFilter({ query: "" })}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-zinc-500 hover:text-zinc-200"
            >
              <X size={13} />
            </button>
          )}
        </label>

        <label className="shrink-0 inline-flex items-center gap-2 h-9 px-3 rounded-md border border-border text-xs text-zinc-400 cursor-pointer select-none hover:text-zinc-200">
          <input type="checkbox" checked={thirdOnly} onChange={(e) => setFilter({ thirdOnly: e.target.checked })} className="accent-amber-300" />
          3rd party
        </label>

        <label className="shrink-0">
          <span className="sr-only">Sort</span>
          <select
            value={sort}
            onChange={(e) => setFilter({ sort: e.target.value })}
            className="h-9 px-2 rounded-md border border-border bg-panel text-xs text-zinc-300 focus:outline-none focus:border-zinc-500"
          >
            {Object.entries(SORTS).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <div className="shrink-0 flex rounded-md border border-border overflow-hidden" role="group" aria-label="View">
          <ViewButton active={view === "list"} onClick={() => setFilter({ view: "list" })} icon={List} label="List view" />
          <ViewButton active={view === "grid"} onClick={() => setFilter({ view: "grid" })} icon={LayoutGrid} label="Gallery view (g)" />
        </div>

        <button
          type="button"
          onClick={() => copy(visible.map((e) => e.url).join("\n"), "all")}
          disabled={!visible.length}
          title="Copy every URL in the current view, one per line"
          className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-border text-xs text-zinc-400 hover:text-zinc-100 disabled:opacity-40"
        >
          {copied === "all" ? <Check size={13} /> : <ClipboardList size={13} />}
          {copied === "all" ? "Copied" : `Copy ${visible.length} URLs`}
        </button>

        <ShortcutsHelp />
      </div>

      {(domain || problemsOnly) && (
        <div className="flex flex-wrap gap-2">
          {domain && (
            <Chip icon={Globe} onClear={() => setFilter({ domain: null })}>
              Only {domain}
            </Chip>
          )}
          {problemsOnly && (
            <Chip icon={AlertTriangle} onClear={() => setFilter({ problemsOnly: false })}>
              Only problems
            </Chip>
          )}
        </div>
      )}
    </div>
  );
}

function Chip({ icon: Icon, onClear, children }) {
  return (
    <span className="inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1 rounded-md bg-cyan-300/10 text-cyan-100 text-xs">
      <Icon size={12} aria-hidden /> {children}
      <button type="button" onClick={onClear} aria-label="Remove filter" className="p-1 rounded hover:bg-white/10">
        <X size={12} />
      </button>
    </span>
  );
}

const SHORTCUTS = [
  ["/", "Search"],
  ["↑ ↓  or  j k", "Move through requests"],
  ["c", "Copy the selected URL"],
  ["o", "Open the selected URL"],
  ["g", "Switch list / gallery"],
  ["Esc", "Close / clear"],
  ["?", "Show this help"],
];

function ShortcutsHelp() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "?" && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) setOpen((o) => !o);
      if (e.key === "Escape") setOpen(false);
    };
    const onClick = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, []);

  return (
    <div ref={ref} className="relative shrink-0 hidden sm:block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Keyboard shortcuts (?)"
        title="Keyboard shortcuts (?)"
        className="h-9 w-9 flex items-center justify-center rounded-md border border-border text-zinc-500 hover:text-zinc-200"
      >
        <Keyboard size={15} />
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-20 w-64 rounded-md border border-border bg-panel p-3 shadow-xl">
          <div className="text-xs text-zinc-300 mb-2">Keyboard shortcuts</div>
          <dl className="space-y-1.5">
            {SHORTCUTS.map(([keys, what]) => (
              <div key={keys} className="flex justify-between gap-3 text-[11px]">
                <dt className="font-mono text-cyan-200/90 whitespace-pre">{keys}</dt>
                <dd className="text-zinc-400 text-right">{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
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

function IconButton({ onClick, icon: Icon, label, className = "" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      className={`inline-flex items-center justify-center size-8 rounded-md border border-edge text-zinc-300 hover:bg-white/5 hover:text-zinc-100 ${className}`}
    >
      <Icon size={14} aria-hidden />
      <span className="sr-only">{label}</span>
    </button>
  );
}
