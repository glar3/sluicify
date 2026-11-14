import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { useScan } from "./hooks/useScan.js";
import { UrlForm } from "./components/UrlForm.jsx";
import { ScanTerminal } from "./components/ScanTerminal.jsx";
import { EmptyState } from "./components/EmptyState.jsx";
import { SummaryBar, Toolbar } from "./components/Toolbar.jsx";
import { Gallery, RequestList } from "./components/ResultsList.jsx";
import { RequestDetail } from "./components/RequestDetail.jsx";
import { Overview } from "./components/Overview.jsx";
import { Logo } from "./components/Logo.jsx";
import { ReportCard } from "./components/ReportCard.jsx";
import { Footer, InfoPage, PAGES } from "./components/InfoPages.jsx";
import {
  SORTS,
  clearHistory,
  clearSession,
  downloadJson,
  hostOf,
  isProblem,
  loadHistory,
  loadSession,
  normalizeUrl,
  pushHistory,
  safeHref,
  saveScan,
  saveUi,
} from "./lib.js";

const DEFAULT_FILTERS = {
  group: "all",
  query: "",
  thirdOnly: false,
  view: "list",
  sort: "order",
  domain: null,
  problemsOnly: false,
};

// Clicking a report-card reason shows the requests behind it.
const REASON_FILTERS = {
  trackers: { group: "tracker" },
  thirdParty: { thirdOnly: true },
  size: { sort: "size" },
  problems: { problemsOnly: true },
};

export default function App() {
  const { status, data, error, run, restore } = useScan();
  const [input, setInput] = useState("");
  const [target, setTarget] = useState("");
  const [history, setHistory] = useState(loadHistory);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [activeId, setActiveId] = useState(null);
  const [overviewOpen, setOverviewOpen] = useState(false); // phones only
  // /about, /privacy, /acceptable-use show a page instead of the scanner.
  const [infoPath, setInfoPath] = useState(() => (PAGES[window.location.pathname] ? window.location.pathname : null));

  const urlRef = useRef(null);
  const searchRef = useRef(null);
  const restored = useRef(false);

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));

  function scan(raw) {
    const url = normalizeUrl(raw);
    if (!url) return;
    setInput(url);
    setTarget(url);
    setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view }));
    setActiveId(null);
    restored.current = false;
    setInfoPath(null);
    window.history.replaceState(null, "", `/?url=${encodeURIComponent(url)}`);
    run(url);
  }

  // On load: bring back this tab's last scan if the address still points at it
  // (so a refresh keeps everything); otherwise run the ?url= deep link.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // StrictMode runs effects twice in dev
    started.current = true;
    if (infoPath) return; // an info page: don't restore or start a scan
    const param = new URLSearchParams(window.location.search).get("url");
    const { scan: saved, ui } = loadSession();
    if (saved && (!param || normalizeUrl(param) === saved.target)) {
      restored.current = true;
      setTarget(saved.target);
      setInput(saved.target);
      setFilters({ ...DEFAULT_FILTERS, ...ui?.filters });
      setActiveId(ui?.activeId ?? null);
      window.history.replaceState(null, "", `/?url=${encodeURIComponent(saved.target)}`);
      restore(saved.data);
    } else if (param) {
      scan(param);
    } else {
      urlRef.current?.focus();
    }
    // eslint-disable-next-line react/exhaustive-deps
  }, []);

  // A fresh result: remember it for refreshes and in recent scans.
  useEffect(() => {
    if (status !== "success" || restored.current) return;
    saveScan({ target, data });
    setHistory(pushHistory({ url: target, total: data.total, at: Date.now() }));
    // eslint-disable-next-line react/exhaustive-deps
  }, [data]);

  useEffect(() => {
    if (status === "success") saveUi({ filters, activeId });
  }, [filters, activeId, status]);

  const entries = useMemo(() => {
    if (!data) return [];
    let id = 0;
    return Object.entries(data.groups).flatMap(([group, items]) =>
      items.map((e) => ({ ...e, id: id++, group, thirdParty: Boolean(e.thirdParty) })),
    );
  }, [data]);

  const counts = useMemo(() => {
    const c = { all: entries.length };
    for (const e of entries) c[e.group] = (c[e.group] ?? 0) + 1;
    return c;
  }, [entries]);

  const visible = useMemo(() => {
    const { group, query, thirdOnly, domain, problemsOnly, sort } = filters;
    const q = query.trim().toLowerCase();
    return entries
      .filter(
        (e) =>
          (group === "all" || e.group === group) &&
          (!thirdOnly || e.thirdParty) &&
          (!domain || hostOf(e.url) === domain) &&
          (!problemsOnly || isProblem(e)) &&
          (!q ||
            e.url.toLowerCase().includes(q) ||
            e.type.includes(q) ||
            (e.contentType ?? "").includes(q) ||
            (e.tracker ?? "").toLowerCase().includes(q)),
      )
      .toSorted(SORTS[sort]?.fn ?? SORTS.order.fn);
  }, [entries, filters]);

  const active = entries.find((e) => e.id === activeId) ?? null;

  // Keyboard shortcuts (the ? help lives in Toolbar).
  useEffect(() => {
    function onKey(e) {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === "Escape") {
        if (typing) e.target.blur();
        else {
          setActiveId(null);
          setOverviewOpen(false);
        }
        return;
      }
      if (typing || status !== "success" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "g") {
        setFilter({ view: filters.view === "grid" ? "list" : "grid" });
      } else if (e.key === "c" && active) {
        navigator.clipboard?.writeText(active.url).catch(() => {});
      } else if (e.key === "o" && active && safeHref(active.url)) {
        window.open(active.url, "_blank", "noopener,noreferrer");
      } else if (["ArrowDown", "ArrowUp", "j", "k"].includes(e.key) && visible.length) {
        e.preventDefault();
        const i = visible.findIndex((v) => v.id === activeId);
        const step = e.key === "ArrowDown" || e.key === "j" ? 1 : -1;
        const next = i === -1 ? 0 : Math.min(visible.length - 1, Math.max(0, i + step));
        setActiveId(visible[next].id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, activeId, active, status, filters.view]);

  const host = hostOf(target);

  useEffect(() => {
    document.title = infoPath ? `${PAGES[infoPath].title} · Sluicify` : host ? `${host} · Sluicify` : "Sluicify";
  }, [infoPath, host]);
  const panelOpen = Boolean(active) || overviewOpen;

  return (
    <div className="min-h-dvh lg:h-dvh flex flex-col bg-canvas text-zinc-100 font-body">
      <header className="shrink-0 border-b border-border px-4 py-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <a
            href="/"
            onClick={() => clearSession()}
            className="flex items-center gap-2 shrink-0 self-start sm:self-auto"
            aria-label="Sluicify home"
          >
            <Logo busy={status === "loading"} className="size-8" />
            <span className="font-display text-xl font-semibold tracking-tight">sluicify</span>
          </a>
          <div className="flex-1 sm:max-w-2xl sm:ml-auto">
            <UrlForm ref={urlRef} value={input} onChange={setInput} onSubmit={scan} loading={status === "loading"} />
          </div>
        </div>
      </header>

      <main className="flex-1 lg:min-h-0 flex flex-col">
        {infoPath && <InfoPage path={infoPath} />}

        {!infoPath && status === "idle" && (
          <EmptyState history={history} onPick={scan} onClearHistory={() => setHistory(clearHistory())} />
        )}

        {!infoPath && status === "loading" && (
          <div className="flex-1 flex items-center justify-center p-6">
            <ScanTerminal url={host} />
          </div>
        )}

        {!infoPath && status === "error" && (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md text-center space-y-4">
              <AlertTriangle size={22} className="mx-auto text-rose-300" />
              <div className="text-sm text-zinc-300">{error}</div>
              <button
                type="button"
                onClick={() => scan(target)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md border border-border text-xs text-zinc-300 hover:bg-white/5"
              >
                <RotateCw size={13} /> Try again
              </button>
            </div>
          </div>
        )}

        {!infoPath && status === "success" && data && (
          <>
            <SummaryBar
              data={data}
              host={host}
              onRescan={() => scan(target)}
              onOverview={() => {
                setActiveId(null);
                setOverviewOpen(true);
              }}
              onExport={() =>
                downloadJson(
                  { url: data.url, scannedAt: data.scannedAt, total: data.total, report: data.report, requests: entries },
                  `sluicify-${host}-${data.scannedAt.slice(0, 10)}.json`,
                )
              }
            />
            {data.report && (
              <ReportCard
                report={data.report}
                onReason={(key) => {
                  setActiveId(null);
                  if (key === "cookies") {
                    // Cookies aren't requests: show them in the overview instead of filtering.
                    setOverviewOpen(true);
                    requestAnimationFrame(() =>
                      document.getElementById("overview-cookies")?.scrollIntoView({ behavior: "smooth", block: "start" }),
                    );
                    return;
                  }
                  const patch = REASON_FILTERS[key];
                  if (patch) setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view, ...patch }));
                }}
              />
            )}
            <Toolbar counts={counts} filters={filters} setFilter={setFilter} visible={visible} searchRef={searchRef} />
            <div className="flex-1 lg:min-h-0 flex">
              <section className="flex-1 min-w-0 lg:overflow-y-auto" aria-label="Requests">
                {visible.length === 0 ? (
                  <div className="p-10 text-center text-sm text-zinc-600 space-y-3">
                    <div>No requests match these filters.</div>
                    <button
                      type="button"
                      onClick={() => setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view }))}
                      className="h-8 px-3 rounded-md border border-border text-xs text-zinc-300 hover:bg-white/5"
                    >
                      Clear all filters
                    </button>
                  </div>
                ) : filters.view === "grid" ? (
                  <Gallery entries={visible} activeId={activeId} onSelect={setActiveId} />
                ) : (
                  <RequestList entries={visible} activeId={activeId} onSelect={setActiveId} />
                )}
              </section>

              <aside
                aria-label={active ? "Request details" : "Scan overview"}
                className={`${panelOpen ? "fixed inset-0 z-30" : "hidden"} bg-canvas overflow-y-auto p-5
                  lg:static lg:z-auto lg:block lg:w-[420px] xl:w-[480px] lg:shrink-0 lg:border-l lg:border-border lg:bg-[#0a0a0c]`}
              >
                {active ? (
                  <RequestDetail entry={active} onClose={() => setActiveId(null)} />
                ) : (
                  <Overview
                    entries={entries}
                    screenshot={data.screenshot}
                    host={host}
                    consentTool={data.report?.consent?.tool}
                    cookies={data.cookies}
                    scannedAt={data.scannedAt}
                    onClose={() => setOverviewOpen(false)}
                    onDomain={(domain) => {
                      setFilter({ domain, group: "all" });
                      setOverviewOpen(false);
                    }}
                    onProblems={() => {
                      setFilter({ problemsOnly: true, group: "all" });
                      setOverviewOpen(false);
                    }}
                    onGroup={(group) => {
                      setFilter({ group });
                      setOverviewOpen(false);
                    }}
                  />
                )}
              </aside>
            </div>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
