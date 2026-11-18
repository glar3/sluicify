import { useEffect, useId, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button, Input, Menu, TabBar } from "glisse";
import { slots } from "./settings/ui.jsx";
import {
  AlertTriangle,
  Check,
  Download,
  Globe,
  Info,
  Keyboard,
  Link2,
  RotateCw,
  Search,
  Shapes,
  Share2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { GROUPS, GROUP_BY_KEY, SORTS, activeFilterKeys, formatDate, saveUi, timeAgo, timeLeft } from "../lib.js";
import { GROUP_HELP } from "../glossary.js";
import { useCopy } from "../hooks/useCopy.js";
import { useMediaQuery } from "../hooks/useMediaQuery.js";
import { useStickyBar } from "../hooks/useStickyBar.js";

export const TABS = [
  ["verdict", "Verdict"],
  ["requests", "Requests"],
  ["media", "Media"],
  ["cookies", "Cookies"],
];

// Under the header on every result: which page, when it was captured and
// whether that's a saved copy. When it will be deleted is in the scan-info disclosure.
// source: "scan" (just asked the server), "saved" (reopened from the
// account), "local" (this device's copy), "offline" (device copy, server
// unreachable).
function statusLine(data, source, signedIn, now) {
  const ago = timeAgo(data.scannedAt);
  if (source === "offline") return [`offline copy · captured ${ago}`];
  if (data.saved) {
    const fresh = now < data.freshUntil;
    return [`captured ${ago}`, data.cached ? "reused" : fresh ? "fresh" : "stale"];
  }
  if (source === "local") return [`saved on this device · scanned ${ago}`];
  if (data.notSaved === "full") return [`scanned ${ago}`, "not saved: history full"];
  if (data.notSaved) return [`scanned ${ago}`, "not saved"];
  return [`scanned ${ago}`, ...(signedIn ? [] : ["not saved"])];
}

// Exactly when this scan was taken and when it goes away, for people who want the date.
function scanFacts(data, source) {
  const facts = [`Captured ${formatDate(Date.parse(data.scannedAt))}.`];
  if (data.saved && data.expiresAt) facts.push(`Deleted ${formatDate(data.expiresAt)} (${timeLeft(data.expiresAt)}).`);
  else if (source === "local") facts.push("Kept on this device only, until you clear your recent scans or it expires.");
  else facts.push("Not saved: it exists on this page only.");
  return facts;
}

function ScanInfo({ facts }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => (e.type === "keydown" ? e.key === "Escape" : !ref.current?.contains(e.target)) && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", away);
    };
  }, [open]);
  return (
    <span ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Scan details"
        className="inline-flex size-6 items-center justify-center rounded-md text-faint hover:text-ink max-sm:size-11"
      >
        <Info size={14} aria-hidden />
      </button>
      {open && (
        <div role="region" aria-label="Scan details" className="absolute left-0 top-full z-30 mt-1 w-64 rounded-xl border border-border bg-raised p-3 text-xs text-ink float-layer">
          {facts.map((f) => (
            <p key={f} className="[&+p]:mt-1.5">
              {f}
            </p>
          ))}
        </div>
      )}
    </span>
  );
}

// Leave the sample for the start page.
const goOwn = () => {
  saveUi(null);
  window.location.assign("/");
};

// One structure for every scan. A: the domain and the scan-level actions. B: how fresh it
// is. C: the four views. Sample scans differ only in what is conditional: a Sample badge and
// note, and "Scan your own" in place of Share and Rescan.
export function ResultBar({ data, host, tab, setTab, tabCounts, source, signedIn, onRescan, onShare, onExport, delta = null, sample = false }) {
  const { copied, copy } = useCopy();
  const phone = useMediaQuery("(max-width: 639px)");
  const barRef = useStickyBar();
  const tabsRef = useRef(null);
  // Glisse tab items carry no attributes of their own, so mark them for the tour here.
  useEffect(() => {
    tabsRef.current?.querySelectorAll('[role="tab"]').forEach((el, i) => {
      el.dataset.tour = `tab-${TABS[i][0]}`;
    });
  });
  const shownTab = useRef(null);
  useEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab; // only when the tab changes, so it never fights a manual scroll
    tabsRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000); // keep "x min ago" fresh
    return () => clearInterval(id);
  }, []);

  const copyOfSomething = source !== "scan" || data.cached || (data.saved && now >= data.freshUntil);
  // Parts of the address were hidden for privacy, so it can't be scanned as-is.
  const redacted = /%5Bredacted%5D|\[redacted\]/.test(data.url ?? "");
  const more = [
    { label: "Export JSON", icon: <Download size={14} aria-hidden />, onSelect: onExport },
    ...(!signedIn && !sample
      ? [{ label: copied === "link" ? "Copied" : "Copy link", icon: copied === "link" ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />, onSelect: () => copy(window.location.href, "link") }]
      : []),
  ];
  // On a phone Share and Scan fresh live in the one options menu, so the header stays two columns.
  const shareItem = onShare && { label: "Share", icon: <Share2 size={14} aria-hidden />, onSelect: onShare };
  const rescanItem = !sample && !redacted && { label: copyOfSomething ? "Scan fresh" : "Rescan", icon: <RotateCw size={14} aria-hidden />, onSelect: onRescan };
  const ownItem = sample && { label: "Scan your own", icon: <Search size={14} aria-hidden />, onSelect: goOwn };
  const lead = [shareItem, rescanItem, ownItem].filter(Boolean);
  const menuItems = phone ? [...lead, ...(lead.length ? ["separator"] : []), ...more] : more;

  // Layout: a phone gets a two-column header (title and metadata, options button) with the tabs on
  // their own row. From md the header and tabs stack inside the sticky bar. From xl they share one
  // row in a three-track grid (balanced outer tracks, so the tabs sit in the middle of the full
  // width); the 1280px threshold leaves room for the actions beside long domains and big counts.
  return (
    <div ref={barRef} className="contents md:block md:sticky md:top-0 md:z-20 md:border-b md:border-border md:bg-desk/90 md:backdrop-blur md:px-6 md:py-3 xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] xl:items-center xl:gap-x-6">
      <div className="order-[-3] grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 px-4 pb-3 pt-2 sm:px-6 md:order-none md:p-0 xl:contents">
        <div className="min-w-0 xl:col-start-1 xl:row-start-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="min-w-0 truncate font-display text-xl font-semibold tracking-tight text-ink" title={host}>
              {host}
            </h1>
            {sample && (
              <span data-tour="sample-badge" className="shrink-0 rounded-md border border-border bg-raised px-2 py-0.5 text-xs font-medium text-muted">
                Sample
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-1">
            <div data-tour="result-status" className="min-w-0 truncate font-mono text-xs text-muted">
              {statusLine(data, source, signedIn, now).join(" · ")}
            </div>
            {!sample && <ScanInfo facts={scanFacts(data, source)} />}
          </div>
          {sample && <p className="mt-1 text-xs text-muted">Illustrative data from a made-up site, so nothing here is real.</p>}
          {delta && (
            <div role="status" className="mt-1 font-mono text-xs text-muted">
              {delta}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 xl:col-start-3 xl:row-start-1 xl:justify-self-end">
          {!phone &&
            (sample ? (
              <>
                {/* Only present while the guided tour explains sharing: a sample cannot be shared. */}
                {onShare && (
                  <Button data-tour="share-button" onClick={onShare} icon={<Share2 size={13} aria-hidden />}>
                    Share
                  </Button>
                )}
                {/* Secondary on purpose: the filled coral Scan in the header is the primary action. */}
                <Button className="!border !border-border !bg-surface !text-ink hover:!bg-raised" onClick={goOwn}>
                  Scan your own
                </Button>
              </>
            ) : (
              <>
                {onShare && (
                  <Button data-tour="share-button" onClick={onShare} icon={<Share2 size={13} aria-hidden />}>
                    Share
                  </Button>
                )}
                {redacted ? (
                  <span title="Part of this address was hidden for privacy. Paste the full address to scan it again." className="px-2 text-xs text-muted">
                    Paste the full address to rescan
                  </span>
                ) : (
                  <Button onClick={onRescan} icon={<RotateCw size={13} aria-hidden />}>
                    {copyOfSomething ? "Scan fresh" : "Rescan"}
                  </Button>
                )}
              </>
            ))}
          <div data-tour={phone && onShare ? "share-button" : undefined}>
            <Menu aria-label="More actions" items={menuItems} />
          </div>
        </div>
      </div>
      <div ref={tabsRef} className="order-[-1] w-full sticky top-0 z-20 overflow-x-auto border-b border-border bg-desk/95 px-4 py-2 backdrop-blur [scrollbar-width:none] sm:px-6 md:static md:overflow-visible [&::-webkit-scrollbar]:hidden md:z-auto md:order-none md:mt-3 md:w-auto md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none xl:col-start-2 xl:row-start-1 xl:mt-0 xl:justify-self-center">
        <TabBar
          aria-label="Result views"
          items={TABS.map(([key, label]) => ({
            value: key,
            label: (
              <>
                {label}
                {tabCounts[key] != null && <span className="ml-1.5 font-mono text-xs tabular-nums text-faint">{tabCounts[key]}</span>}
              </>
            ),
          }))}
          value={tab}
          onValueChange={setTab}
          style={{ ...slots(TABS.map(([key, label]) => `${label} ${tabCounts[key] ?? ""}`), -4000), maxWidth: "none" }}
        />
      </div>
    </div>
  );
}

const PROBLEM_TEXT = { any: "Only problems", http: "Only HTTP errors", network: "Only network failures" };
const SECTION = "font-mono text-xs uppercase tracking-wider text-faint";
const ROW = "flex w-full cursor-pointer select-none items-center gap-2 rounded-md px-2 h-11 fine:h-9 text-left text-sm text-ink hover:bg-wash/5";
const CHECK = "size-4 shrink-0 accent-[rgb(var(--c-accent))]";

// The filtering restrictions that are on, each with the way to remove it. Sorting and display
// (list or gallery, grouping) are not restrictions, so they never appear here or in the count.
function activeChips(filters, setFilter) {
  const { group, domain, problemsOnly } = filters;
  const chip = {
    group: [Shapes, `Type: ${GROUP_BY_KEY[group]?.label ?? group}`, { group: "all" }],
    domain: [Globe, `Only ${domain}`, { domain: null }],
    third: [Globe, "Other sites only", { thirdOnly: false }],
    problems: [AlertTriangle, PROBLEM_TEXT[problemsOnly === true ? "any" : problemsOnly], { problemsOnly: false }],
  };
  return activeFilterKeys(filters).map((key) => ({ key, icon: chip[key][0], text: chip[key][1], clear: () => setFilter(chip[key][2]) }));
}

const clearAll = { group: "all", domain: null, thirdOnly: false, problemsOnly: false };

export function Section({ title, children }) {
  const id = useId();
  return (
    <section role="group" aria-labelledby={id} className="space-y-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 id={id} className={SECTION}>
        {title}
      </h3>
      {children}
    </section>
  );
}

// One choice among several (a real radio, so arrow keys and screen readers work as expected).
export function Radio({ name, checked, onChange, children, hint }) {
  return (
    <label className={ROW} title={hint}>
      <input type="radio" name={name} data-menu-item checked={checked} onChange={onChange} className={CHECK} />
      {children}
    </label>
  );
}

// Everything that narrows or arranges the list, in four sections: what to show (types and
// source), what went wrong, the order, and how it is laid out.
function FilterPanelBody({ counts, filters, setFilter, chips, keys, setKeys, shortcuts }) {
  const { group, thirdOnly, problemsOnly, sort, view, groupSegments } = filters;
  const id = useId();
  const types = GROUPS.filter(({ key }) => key === "all" || counts[key] || group === key);
  const problems = [
    [false, "All requests", null, "Do not filter by status"],
    [true, "Any problem", (counts.http ?? 0) + (counts.network ?? 0), "Every request that failed one way or the other"],
    ["http", "HTTP errors", counts.http ?? 0, "The server answered with an error status (404, 500 and so on)"],
    ["network", "Network failures", counts.network ?? 0, "No answer at all: blocked, refused, DNS failure or timeout"],
  ];
  return (
    <div className="space-y-4 text-sm">
      <Section title="Request types">
        <div className="grid grid-cols-2 gap-2">
          {types.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              data-menu-item
              aria-pressed={group === key}
              title={GROUP_HELP[key]}
              onClick={() => setFilter({ group: key })}
              className={`flex h-11 fine:h-9 items-center justify-between gap-2 rounded-md border px-3 text-sm transition-colors duration-150
                ${group === key ? "border-accent bg-accent-soft font-medium text-ink" : "border-border bg-surface text-muted hover:bg-raised hover:text-ink"}`}
            >
              {label}
              <span className="font-mono text-xs tabular-nums text-muted">{counts[key] ?? 0}</span>
            </button>
          ))}
        </div>
        <label className={ROW}>
          <input type="checkbox" data-menu-item checked={Boolean(thirdOnly)} onChange={(e) => setFilter({ thirdOnly: e.target.checked })} className={CHECK} />
          Other sites only
        </label>
      </Section>

      <Section title="Problems and status">
        {problems.map(([value, label, n, hint]) => (
          <Radio key={label} name={`${id}-problems`} checked={(problemsOnly || false) === value} onChange={() => setFilter({ problemsOnly: value })} hint={hint}>
            {label}
            {n != null && <span className="ml-auto font-mono text-xs tabular-nums text-muted">{n}</span>}
          </Radio>
        ))}
      </Section>

      <Section title="Sort">
        {Object.entries(SORTS).map(([key, { label }]) => (
          <Radio key={key} name={`${id}-sort`} checked={sort === key} onChange={() => setFilter({ sort: key })}>
            {label}
          </Radio>
        ))}
      </Section>

      <Section title="Display">
        <Radio name={`${id}-view`} checked={view === "list"} onChange={() => setFilter({ view: "list" })}>
          List
        </Radio>
        <Radio name={`${id}-view`} checked={view === "grid"} onChange={() => setFilter({ view: "grid" })}>
          Gallery {shortcuts && <kbd className="key-cap">g</kbd>}
        </Radio>
        {groupSegments !== undefined && (
          <label className={ROW}>
            <input type="checkbox" data-menu-item checked={groupSegments} onChange={(e) => setFilter({ groupSegments: e.target.checked })} className={CHECK} />
            Group segments
          </label>
        )}
      </Section>

      {chips.length > 0 && (
        <button type="button" data-menu-item onClick={() => setFilter(clearAll)} className="flex h-11 fine:h-9 w-full items-center justify-center rounded-md border border-border text-sm text-ink hover:bg-raised">
          Clear filters
        </button>
      )}

      {shortcuts && (
        <div className="border-t border-border pt-2">
          <button type="button" data-menu-item aria-expanded={keys} onClick={() => setKeys((k) => !k)} className={ROW}>
            <Keyboard size={14} aria-hidden className="shrink-0" />
            Keyboard shortcuts
          </button>
          {keys && (
            <dl className="space-y-1.5 px-2.5 pb-2 pt-1">
              {SHORTCUTS.map(([k, what]) => (
                <div key={k} className="flex justify-between gap-3 text-xs">
                  <dt className="font-mono text-accent whitespace-pre">{k}</dt>
                  <dd className="text-right text-muted">{what}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

const FILTER_BTN = "relative inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-strong bg-surface text-sm font-medium text-ink transition-colors duration-150 hover:bg-raised";

function Badge({ n }) {
  return (
    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-ink px-1.5 font-mono text-xs font-medium leading-5 tabular-nums text-desk">
      {n}
      <span className="sr-only"> active</span>
    </span>
  );
}

// The Filters control. Desktop: a labelled button and a panel under it. Phone: an icon button and
// a bottom sheet (a real dialog: focus moves in, is trapped, Escape closes, focus goes back).
export function FiltersControl({ phone, counts, filters, setFilter, chips, renderBody }) {
  const [open, setOpen] = useState(false);
  const [keys, setKeys] = useState(false);
  const wrap = useRef(null);
  const trigger = useRef(null);
  const n = chips.length;
  const body = (shortcuts) => renderBody ? renderBody() : <FilterPanelBody counts={counts} filters={filters} setFilter={setFilter} chips={chips} keys={keys} setKeys={setKeys} shortcuts={shortcuts} />;

  // "?" opens the panel with the shortcut list (desktop only).
  useEffect(() => {
    if (phone || renderBody) return undefined; // the "?" shortcut list belongs to the Requests page
    const onKey = (e) => {
      if (e.key === "?" && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        setOpen((o) => !o);
        setKeys(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phone, renderBody]);

  useEffect(() => {
    if (!open || phone) return undefined;
    const onDown = (e) => wrap.current && !wrap.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, phone]);

  if (phone) {
    return (
      <Dialog.Root
        open={open}
        onOpenChange={(o) => {
          if (o) document.activeElement?.blur?.(); // put the on-screen keyboard away first
          setOpen(o);
        }}
      >
        <Dialog.Trigger asChild>
          <button type="button" aria-label={n ? `Filters, ${n} active` : "Filters"} className={`${FILTER_BTN} size-11`}>
            <SlidersHorizontal size={18} aria-hidden />
            {n > 0 && (
              <span aria-hidden className="absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-ink px-1 font-mono text-xs font-medium leading-5 tabular-nums text-desk">
                {n}
              </span>
            )}
          </button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
          <Dialog.Content
            aria-describedby={undefined}
            className="float-layer fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-xl border border-b-0 border-border bg-surface focus:outline-none"
          >
            <div className="flex items-center justify-between px-4 pb-1 pt-3">
              <Dialog.Title className="font-display text-lg font-semibold text-ink">Filters</Dialog.Title>
              <Dialog.Close aria-label="Close filters" className="inline-flex size-11 items-center justify-center rounded-full hover:bg-wash/10">
                <X size={18} aria-hidden />
              </Dialog.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">{body(false)}</div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  const onKeyDown = (e) => {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp") && e.target.type !== "radio") {
      e.preventDefault();
      const items = [...wrap.current.querySelectorAll("[data-menu-item]")];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (!open && e.key === "ArrowDown" && e.target === trigger.current) {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <div ref={wrap} onKeyDown={onKeyDown} className="relative shrink-0">
      <button ref={trigger} type="button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} className={`${FILTER_BTN} h-10 px-4`}>
        <SlidersHorizontal size={15} aria-hidden />
        Filters
        {n > 0 && <Badge n={n} />}
      </button>
      {open && (
        <div role="dialog" aria-label="Filters" className="float-layer absolute right-0 top-full z-20 mt-2 max-h-[min(70vh,36rem)] w-[22rem] overflow-y-auto rounded-xl border border-border bg-surface p-4">
          {body(true)}
        </div>
      )}
    </div>
  );
}

function Chip({ icon: Icon, onClear, label, children }) {
  return (
    <span className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-accent-soft pl-3 text-sm text-ink">
      <Icon size={13} aria-hidden className="text-accent" />
      {children}
      <button
        type="button"
        onClick={onClear}
        onFocus={(e) => e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })}
        aria-label={`Remove filter: ${label}`}
        className="relative flex size-9 items-center justify-center rounded-full after:absolute after:-inset-[5px] after:content-[''] hover:bg-wash/10"
      >
        <X size={13} aria-hidden />
      </button>
    </span>
  );
}

// Chips sit in one row. On a phone that row scrolls sideways (the next chip peeks in, and an edge
// fade says which way there is more); from sm up it wraps. Clear all stays outside the scrolling
// part, so it is always in reach.
export function ChipRow({ chips, onClearAll }) {
  const scroller = useRef(null);
  const [more, setMore] = useState({ left: false, right: false });

  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const measure = () => {
      const scrollable = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible";
      const left = scrollable && el.scrollLeft > 1;
      const right = scrollable && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const watch = () => {
      for (const child of el.children) observer.observe(child);
      measure();
    };
    watch();
    const changes = new MutationObserver(watch); // chips added or removed
    changes.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", measure);
      observer.disconnect();
      changes.disconnect();
    };
  }, []);

  const fade = 28;
  const mask = more.left || more.right
    ? `linear-gradient(to right, ${more.left ? `transparent, #000 ${fade}px` : "#000, #000"}, ${more.right ? `#000 calc(100% - ${fade}px), transparent` : "#000, #000"})`
    : undefined;

  return (
    <div className="mt-3 flex items-center gap-2" role="group" aria-label="Active filters">
      <div
        ref={scroller}
        data-more-left={more.left || undefined}
        data-more-right={more.right || undefined}
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        className="-my-1 -ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto py-1 overscroll-x-contain px-4 [scrollbar-width:none] sm:ml-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {chips.map(({ key, icon, text, clear }) => (
          <Chip key={key} icon={icon} onClear={clear} label={text}>
            {text}
          </Chip>
        ))}
      </div>
      <button type="button" onClick={onClearAll} className="h-11 fine:h-9 shrink-0 px-2 text-sm text-muted underline underline-offset-2 hover:text-ink">
        Clear all
      </button>
    </div>
  );
}

export function Toolbar({ counts, filters, setFilter, searchRef }) {
  const { query } = filters;
  const barRef = useRef(null);
  const phone = useMediaQuery("(max-width: 639px)");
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
  const chips = activeChips(filters, setFilter);

  return (
    <div ref={barRef} className="z-20 border-b border-border bg-desk/95 px-4 py-4 backdrop-blur sm:px-6 md:sticky top-[var(--bar-h,4.5rem)]">
      <div className="flex items-center gap-2 sm:gap-3">
        <Input
          ref={searchRef}
          type="search"
          aria-label="Search requests"
          icon={<Search size={14} aria-hidden />}
          value={query}
          onValueChange={(v) => setFilter({ query: v })}
          placeholder="Search requests"
          className="h-11 min-w-0 flex-1 font-mono text-xs sm:h-10"
          style={{ maxWidth: "none" }}
        />
        <FiltersControl phone={phone} counts={counts} filters={filters} setFilter={setFilter} chips={chips} />
      </div>
      {chips.length > 0 && <ChipRow chips={chips} onClearAll={() => setFilter(clearAll)} />}
    </div>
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
