import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ClipboardList,
  Download,
  Globe,
  Keyboard,
  Link2,
  RotateCw,
  Search,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { GROUPS, SORTS, formatDate, timeAgo, timeLeft } from "../lib.js";
import { riskyParts, shareableUrl } from "../redact.js";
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

export function ResultBar({ data, host, tab, setTab, tabCounts, source, signedIn, onRescan, onShare, onExport, sample = false }) {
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
  const icons = (
    <>
      {!signedIn && (
        <IconButton
          onClick={() => copy(window.location.href, "link")}
          icon={copied === "link" ? Check : Link2}
          label={copied === "link" ? "Copied" : "Copy link"}
        />
      )}
      <IconButton onClick={onExport} icon={Download} label="Export JSON" />
    </>
  );
  return (
    <div ref={barRef} className="contents md:flex md:sticky md:top-0 md:z-20 md:flex-wrap md:items-end md:gap-x-6 md:gap-y-2 md:px-8 md:pt-3 md:border-b md:border-border md:bg-desk/90 md:backdrop-blur">
      <div className="min-w-0 order-[-3] md:order-none px-4 pt-2 pb-1.5 md:p-0 md:pb-2.5">
        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1 font-display text-base font-semibold tracking-tight text-ink truncate">{host}</div>
          <div className="sm:hidden shrink-0 flex gap-1.5">{icons}</div>
        </div>
        <div data-tour="result-status" className="font-mono text-[11px] text-muted truncate" title={`Captured ${formatDate(Date.parse(data.scannedAt))}${data.expiresAt ? `, deleted ${formatDate(data.expiresAt)}` : ""}`}>
          {statusLine(data, source, signedIn, now).join(" · ")}
        </div>
      </div>
      <nav className="flex gap-0.5 sm:gap-1 overflow-x-auto snap-x order-[-1] w-full sticky top-0 z-20 px-4 border-b border-border bg-desk/95 backdrop-blur md:static md:z-auto md:order-none md:w-auto md:p-0 md:border-0 md:bg-transparent md:backdrop-blur-none md:-mb-px" aria-label="Result views">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            data-tour={`tab-${key}`}
            onClick={() => setTab(key)}
            aria-current={tab === key ? "page" : undefined}
            className={`shrink-0 snap-start px-3 sm:px-3.5 h-11 md:h-auto md:py-2.5 font-display text-sm font-semibold border-b-2 transition-colors duration-150
              ${tab === key ? "text-ink border-accent" : "text-muted border-transparent hover:text-ink"}`}
          >
            {label}
            {tabCounts[key] != null && <span className="ml-1.5 font-mono text-[11px] tabular-nums text-faint">{tabCounts[key]}</span>}
          </button>
        ))}
      </nav>
      <div className={`${sample ? "hidden sm:flex" : "flex"} flex-wrap items-center gap-1.5 order-[-2] md:order-none md:ml-auto px-4 pb-2 md:p-0 md:pb-2`}>
        {sample ? (
          <span className="text-xs text-muted">Sample report: scan a real page to use these.</span>
        ) : redacted ? (
          <span title="Part of this address was hidden for privacy. Paste the full address above to scan it again." className="inline-flex items-center h-10 sm:h-8 px-2 text-xs text-muted">
            Paste the full address to rescan
          </span>
        ) : copyOfSomething ? (
          <button
            type="button"
            onClick={onRescan}
            className="inline-flex items-center gap-1.5 h-10 sm:h-8 px-3 rounded-md border border-accent text-xs font-semibold text-accent transition-colors duration-150 hover:bg-accent-soft"
          >
            <RotateCw size={13} aria-hidden /> Scan fresh
          </button>
        ) : (
          <IconButton onClick={onRescan} icon={RotateCw} label="Rescan" />
        )}
        {!sample && onShare && (
          <button
            type="button"
            data-tour="share-button"
            onClick={onShare}
            className="inline-flex items-center gap-1.5 h-10 sm:h-8 px-3 rounded-md border border-strong text-xs font-semibold text-ink transition-colors duration-150 hover:bg-wash/5"
          >
            <Share2 size={13} aria-hidden /> Share
          </button>
        )}
        <div className="hidden sm:flex items-center gap-1.5">{icons}</div>
      </div>
    </div>
  );
}

export function Toolbar({ counts, filters, setFilter, visible, searchRef }) {
  const { group, query, domain, problemsOnly } = filters;
  const barRef = useRef(null);
  // Publish our height so the details panel can stick below this bar (--filter-h).
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--filter-h", `${el.offsetHeight}px`);
    set();
    const observer = new ResizeObserver(set);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--filter-h");
    };
  }, []);
  const redactable = visible.some((e) => riskyParts(e.url).length > 0);

  return (
    <div ref={barRef} className="md:sticky top-[var(--bar-h,4.5rem)] z-10 border-b border-border bg-desk/95 backdrop-blur px-4 py-2 space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex gap-px overflow-x-auto max-w-full rounded-md border border-border bg-border" role="group" aria-label="Request type">
          {GROUPS.map(({ key, label }) => {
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
                className={`shrink-0 inline-flex items-center gap-1.5 h-10 sm:h-8 px-3 text-xs transition-colors duration-150
                  ${active ? "bg-accent-soft text-ink font-medium" : "bg-surface text-muted hover:text-ink hover:bg-raised"}`}
              >
                {label}
                <span className={`font-mono text-[11px] tabular-nums ${active ? "text-muted" : "text-faint"}`}>{n}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-1 basis-64 min-w-0 items-center gap-2">
          <label className="relative flex-1 min-w-0">
            <span className="sr-only">Filter requests</span>
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setFilter({ query: e.target.value })}
              placeholder="Filter requests"
              className="w-full h-10 sm:h-9 pl-9 pr-9 bg-surface border border-strong rounded-lg font-mono text-xs text-ink placeholder:text-faint focus:border-accent"
            />
            {query && (
              <button
                type="button"
                onClick={() => setFilter({ query: "" })}
                aria-label="Clear filter"
                className="absolute right-0 top-1/2 -translate-y-1/2 size-10 sm:size-9 flex items-center justify-center text-muted hover:text-ink"
              >
                <X size={13} aria-hidden />
              </button>
            )}
          </label>
          <ViewMenu filters={filters} setFilter={setFilter} />
          <CopyMenu visible={visible} redactable={redactable} />
        </div>
      </div>

      {GROUP_HELP[group] && group !== "all" && <p className="hidden md:block text-xs text-muted">{GROUP_HELP[group]}</p>}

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

// One "View" button: 3rd party, group segments, sort, list/gallery and the
// shortcut list. A disclosure like Copy: items are real checkboxes/radios
// reachable by Tab or the arrow keys.
const ITEM = "w-full flex items-center gap-2.5 h-10 sm:h-8 px-2.5 rounded-sm text-left text-xs text-ink cursor-pointer select-none hover:bg-wash/5";
const MENU_LABEL = "px-2.5 pt-2 pb-1 font-mono text-[11px] uppercase tracking-wider text-faint";
const INPUT = "size-4 accent-[rgb(var(--c-accent))]";

function ViewMenu({ filters, setFilter }) {
  const { thirdOnly, view, sort, groupSegments } = filters;
  const [open, setOpen] = useState(false);
  const [keys, setKeys] = useState(false);
  const wrap = useRef(null);
  const trigger = useRef(null);
  const changed = (thirdOnly ? 1 : 0) + (groupSegments === false ? 1 : 0) + (view !== "list" ? 1 : 0) + (sort !== "order" ? 1 : 0);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "?" && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        setOpen((o) => !o);
        setKeys(true);
      }
    };
    const onDown = (e) => wrap.current && !wrap.current.contains(e.target) && setOpen(false);
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, []);

  const onKeyDown = (e) => {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const items = [...wrap.current.querySelectorAll("[data-menu-item]")];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (!open && e.key === "ArrowDown" && e.target === trigger.current) {
      e.preventDefault();
      setOpen(true);
    }
  };

  const radio = (name, value, current, label, patch) => (
    <label key={value} className={ITEM}>
      <input type="radio" name={name} data-menu-item checked={current === value} onChange={() => setFilter(patch)} className={INPUT} />
      {label}
    </label>
  );

  return (
    <div ref={wrap} onKeyDown={onKeyDown} className="relative shrink-0">
      <button ref={trigger} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="true" className={COPY_BTN}>
        <SlidersHorizontal size={13} aria-hidden />
        View
        {changed > 0 && (
          <span className="font-mono text-[11px] tabular-nums text-accent">
            <span aria-hidden>· </span>
            {changed}
            <span className="sr-only"> changed</span>
          </span>
        )}
        <ChevronDown size={12} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-20 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-surface p-1 float-layer">
          <label className={ITEM}>
            <input type="checkbox" data-menu-item checked={thirdOnly} onChange={(e) => setFilter({ thirdOnly: e.target.checked })} className={INPUT} />
            3rd party only
          </label>
          {groupSegments !== undefined && (
            <label className={ITEM}>
              <input type="checkbox" data-menu-item checked={groupSegments} onChange={(e) => setFilter({ groupSegments: e.target.checked })} className={INPUT} />
              Group segments
            </label>
          )}
          <div role="group" aria-label="Sort">
            <div className={MENU_LABEL} aria-hidden>Sort</div>
            {Object.entries(SORTS).map(([key, { label }]) => radio("sluice-sort", key, sort, label, { sort: key }))}
          </div>
          <div role="group" aria-label="Layout">
            <div className={MENU_LABEL} aria-hidden>Layout</div>
            {radio("sluice-view", "list", view, "List", { view: "list" })}
            {radio("sluice-view", "grid", view, <>Gallery <kbd className="key-cap">g</kbd></>, { view: "grid" })}
          </div>
          <div className="mt-1 pt-1 border-t border-border hidden sm:block">
            <button type="button" data-menu-item aria-expanded={keys} onClick={() => setKeys((k) => !k)} className={ITEM}>
              <Keyboard size={13} aria-hidden className="shrink-0" />
              Keyboard shortcuts
            </button>
            {keys && (
              <dl className="space-y-1.5 px-2.5 pb-2 pt-1">
                {SHORTCUTS.map(([k, what]) => (
                  <div key={k} className="flex justify-between gap-3 text-xs">
                    <dt className="font-mono text-accent whitespace-pre">{k}</dt>
                    <dd className="text-muted text-right">{what}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// One "Copy" button that opens a short menu: every URL in the view, or the
// redacted version. A disclosure, not a role=menu: items are plain buttons
// reachable by Tab or the arrow keys.
function CopyMenu({ visible, redactable }) {
  const { copied, copy } = useCopy();
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => wrap.current && !wrap.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onKeyDown = (e) => {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const items = [...wrap.current.querySelectorAll("[data-copy-item]")];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (!open && e.key === "ArrowDown" && e.target === trigger.current) {
      e.preventDefault();
      setOpen(true);
    }
  };

  const item = (key, icon, label, hint, text) => {
    const Icon = copied === key ? Check : icon;
    return (
      <button
        key={key}
        type="button"
        data-copy-item
        title={hint}
        onClick={() => copy(text(), key)}
        className="w-full flex items-center gap-2 h-10 sm:h-8 px-2.5 rounded-sm text-left text-xs text-ink hover:bg-wash/5"
      >
        <Icon size={13} aria-hidden className="shrink-0" />
        {copied === key ? "Copied" : label}
      </button>
    );
  };

  return (
    <div ref={wrap} onKeyDown={onKeyDown} className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        disabled={!visible.length}
        className={COPY_BTN}
      >
        <ClipboardList size={13} aria-hidden />
        Copy
        <ChevronDown size={12} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-20 w-60 rounded-xl border border-border bg-surface p-1 float-layer">
          {item("all", ClipboardList, `Copy ${visible.length} URLs`, "Copy every URL in the current view, one per line", () => visible.map((e) => e.url).join("\n"))}
          {redactable &&
            item("all-redacted", ShieldAlert, "Copy redacted", "Copy every URL without queries or key-like parts. Full addresses may carry identifiers.", () =>
              visible.map((e) => shareableUrl(e.url) ?? e.url).join("\n"),
            )}
        </div>
      )}
    </div>
  );
}

const COPY_BTN =
  "shrink-0 inline-flex items-center gap-1.5 h-10 sm:h-9 px-3 rounded-md border border-strong text-xs text-ink transition-colors duration-150 hover:bg-wash/5 disabled:opacity-40";

function Chip({ icon: Icon, onClear, children }) {
  return (
    <span className="inline-flex items-center gap-1.5 h-8 pl-2.5 pr-1 rounded-md bg-accent-soft text-ink text-xs">
      <Icon size={12} aria-hidden className="text-accent" /> {children}
      <button type="button" onClick={onClear} aria-label="Remove filter" className="size-7 flex items-center justify-center rounded-sm hover:bg-wash/10">
        <X size={12} aria-hidden />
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

function IconButton({ onClick, icon: Icon, label, className = "" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      className={`inline-flex items-center justify-center size-10 sm:size-8 rounded-md border border-strong text-ink transition-colors duration-150 hover:bg-wash/5 ${className}`}
    >
      <Icon size={14} aria-hidden />
      <span className="sr-only">{label}</span>
    </button>
  );
}
