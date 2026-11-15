import { useEffect, useMemo, useRef, useState } from "react";
import { MousePointerClick, RotateCw } from "lucide-react";
import { useScan } from "./hooks/useScan.js";
import { UrlForm } from "./components/UrlForm.jsx";
import { ScanTerminal } from "./components/ScanTerminal.jsx";
import { StartDesk } from "./components/StartDesk.jsx";
import { ResultBar, Toolbar } from "./components/Toolbar.jsx";
import { Gallery, RequestList } from "./components/ResultsList.jsx";
import { RequestDetail } from "./components/RequestDetail.jsx";
import { Verdict } from "./components/Verdict.jsx";
import { CookieList } from "./components/CookieList.jsx";
import { Window } from "./components/Window.jsx";
import { Logo } from "./components/Logo.jsx";
import { InfoPage, PAGES } from "./components/InfoPages.jsx";
import {
  SORTS,
  clearHistory,
  downloadJson,
  hostOf,
  isProblem,
  loadHistory,
  loadStoredScan,
  loadUi,
  makeThumb,
  normalizeUrl,
  previewKind,
  pushHistory,
  safeHref,
  saveUi,
  storeScan,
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

const TAB_KEYS = new Set(["verdict", "requests", "media", "cookies"]);

export default function App() {
  const { status, data, error, run, restore } = useScan();
  const [input, setInput] = useState("");
  const [target, setTarget] = useState("");
  const [history, setHistory] = useState(loadHistory);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [activeId, setActiveId] = useState(null);
  const [tab, setTab] = useState("verdict");
  // /about, /privacy, /acceptable-use show a page instead of the scanner.
  const [infoPath, setInfoPath] = useState(() => (PAGES[window.location.pathname] ? window.location.pathname : null));
  // A ?url= link is looked up in this browser first; show nothing until we know.
  const [booting, setBooting] = useState(() => !infoPath && new URLSearchParams(window.location.search).has("url"));

  const urlRef = useRef(null);
  const searchRef = useRef(null);
  const restored = useRef(false);

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));

  // Point the page at a URL with a fresh view; a scan or a stored result follows.
  function select(url) {
    setInput(url);
    setTarget(url);
    setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view }));
    setActiveId(null);
    setTab("verdict");
    setInfoPath(null);
    window.history.replaceState(null, "", `/?url=${encodeURIComponent(url)}`);
  }

  // options.fresh: skip the server's cache too (the Rescan button).
  function scan(raw, options) {
    const url = normalizeUrl(raw);
    if (!url) return;
    select(url);
    restored.current = false;
    run(url, options);
  }

  // A recent scan: show the copy this browser kept, and scan only if it's gone.
  async function open(url) {
    const saved = await loadStoredScan(url);
    if (!saved) return scan(url);
    select(url);
    restored.current = true;
    restore(saved);
  }

  // Jump from the verdict to the evidence in the Requests view.
  function showRequests(patch) {
    setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view, ...patch }));
    setActiveId(null);
    setTab("requests");
    window.scrollTo({ top: 0 });
  }

  // On load with ?url=: show the copy this browser kept (so a refresh never
  // rescans), back on the same view if this tab was looking at it. Scan only
  // when there's no copy.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // StrictMode runs effects twice in dev
    started.current = true;
    if (infoPath) return; // an info page: don't restore or start a scan
    const param = new URLSearchParams(window.location.search).get("url");
    if (!param) return urlRef.current?.focus();
    const url = normalizeUrl(param);
    loadStoredScan(url).then((saved) => {
      setBooting(false);
      if (!saved) return scan(url);
      select(url);
      const ui = loadUi();
      if (ui?.target === url) {
        setFilters({ ...DEFAULT_FILTERS, ...ui.filters });
        setActiveId(ui.activeId ?? null);
        if (TAB_KEYS.has(ui.tab)) setTab(ui.tab);
      }
      restored.current = true;
      restore(saved);
    });
    // eslint-disable-next-line react/exhaustive-deps
  }, []);

  // A fresh result: remember it for refreshes and on the start page.
  useEffect(() => {
    if (status !== "success" || restored.current) return;
    storeScan(target, data, [...new Set([target, ...loadHistory().map((h) => h.url)])].slice(0, 8));
    let cancelled = false;
    makeThumb(data.screenshot).then((thumb) => {
      if (cancelled) return;
      setHistory(
        pushHistory({
          url: target,
          at: Date.now(),
          total: data.total,
          grade: data.report?.grade,
          trackers: data.report?.counts.trackers ?? 0,
          thumb,
        }),
      );
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react/exhaustive-deps
  }, [data]);

  useEffect(() => {
    if (status === "success") saveUi({ target, filters, activeId, tab });
  }, [target, filters, activeId, tab, status]);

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

  const media = useMemo(() => entries.filter((e) => previewKind(e)), [entries]);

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

  const listed = tab === "media" ? media : visible;
  const active = entries.find((e) => e.id === activeId) ?? null;

  // Keyboard shortcuts (the ? help lives in Toolbar).
  useEffect(() => {
    function onKey(e) {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === "Escape") {
        if (typing) e.target.blur();
        else setActiveId(null);
        return;
      }
      if (typing || status !== "success" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        setTab("requests");
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if (e.key === "g" && tab === "requests") {
        setFilter({ view: filters.view === "grid" ? "list" : "grid" });
      } else if (e.key === "c" && active) {
        navigator.clipboard?.writeText(active.url).catch(() => {});
      } else if (e.key === "o" && active && safeHref(active.url)) {
        window.open(active.url, "_blank", "noopener,noreferrer");
      } else if (["ArrowDown", "ArrowUp", "j", "k"].includes(e.key) && (tab === "requests" || tab === "media") && listed.length) {
        e.preventDefault();
        const i = listed.findIndex((v) => v.id === activeId);
        const step = e.key === "ArrowDown" || e.key === "j" ? 1 : -1;
        const next = i === -1 ? 0 : Math.min(listed.length - 1, Math.max(0, i + step));
        setActiveId(listed[next].id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react/exhaustive-deps
  }, [listed, activeId, active, status, filters.view, tab]);

  const host = hostOf(target);

  useEffect(() => {
    document.title = infoPath ? `${PAGES[infoPath].title} · Sluicify` : host ? `${host} · Sluicify` : "Sluicify";
  }, [infoPath, host]);

  const idle = !infoPath && !booting && status === "idle";
  const tabCounts = { requests: entries.length, media: media.length, cookies: data?.cookies?.length ?? 0 };

  return (
    <div className="min-h-dvh flex flex-col text-zinc-100 font-body">
      <header className="shrink-0 h-16 flex items-center gap-4 px-4 sm:px-8 border-b border-edge bg-desk/80 backdrop-blur">
        <a href="/" onClick={() => saveUi(null)} className="flex items-center gap-2 shrink-0" aria-label="Sluicify home">
          <Logo busy={status === "loading"} className="size-8" />
          <span className="font-display text-xl font-semibold tracking-tight hidden sm:inline">sluicify</span>
        </a>
        {!idle && (
          <div className="flex-1 max-w-xl ml-auto">
            <UrlForm value={input} onChange={setInput} onSubmit={scan} loading={status === "loading"} />
          </div>
        )}
        <nav className={`flex gap-4 text-sm text-zinc-500 shrink-0 ${idle ? "ml-auto" : "hidden md:flex"}`} aria-label="About Sluicify">
          <a href="/about" className="hover:text-zinc-200">
            About
          </a>
          <a href="/privacy" className="hover:text-zinc-200">
            Privacy
          </a>
        </nav>
      </header>

      <main className="flex-1 flex flex-col overflow-x-clip">
        {infoPath && <InfoPage path={infoPath} />}

        {idle && (
          <StartDesk
            urlRef={urlRef}
            input={input}
            setInput={setInput}
            onScan={scan}
            onOpen={open}
            history={history}
            onClearHistory={() => setHistory(clearHistory())}
          />
        )}

        {!infoPath && status === "loading" && (
          <div className="flex-1 grid place-items-center p-6">
            <ScanTerminal url={host} />
          </div>
        )}

        {!infoPath && status === "error" && (
          <div className="flex-1 grid place-items-center p-6">
            <Window title={`curious → ${host || "?"}`} className="w-full max-w-md" bodyClassName="p-6 text-center">
              <div className="font-display text-xl">That didn&apos;t work.</div>
              <div className="mt-2 text-sm text-zinc-400">{error}</div>
              <button
                type="button"
                onClick={() => scan(target)}
                className="mt-5 inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-edge text-sm text-zinc-200 hover:bg-white/5"
              >
                <RotateCw size={14} /> Try again
              </button>
            </Window>
          </div>
        )}

        {!infoPath && status === "success" && data && (
          <>
            <ResultBar
              data={data}
              host={host}
              tab={tab}
              setTab={(t) => {
                setTab(t);
                setActiveId(null);
              }}
              tabCounts={tabCounts}
              saved={Boolean(data.cached) || restored.current}
              onRescan={() => scan(target, { fresh: true })}
              onExport={() =>
                downloadJson(
                  { url: data.url, scannedAt: data.scannedAt, total: data.total, report: data.report, cookies: data.cookies, requests: entries },
                  `sluicify-${host}-${data.scannedAt.slice(0, 10)}.json`,
                )
              }
            />

            {tab === "verdict" && <Verdict data={data} entries={entries} host={host} onRequests={showRequests} onTab={setTab} />}

            {tab === "cookies" && (
              <div className="flex-1 px-4 sm:px-8 py-8">
                <Window
                  title={`cookies — ${data.cookies?.length ?? 0}`}
                  right={`${data.cookies?.filter((c) => c.thirdParty).length ?? 0} from other sites`}
                  className="max-w-3xl mx-auto"
                >
                  {data.cookies?.length ? (
                    <CookieList cookies={data.cookies} scannedAt={data.scannedAt} />
                  ) : (
                    <div className="p-8 text-center font-display text-lg">No cookies.</div>
                  )}
                </Window>
              </div>
            )}

            {(tab === "requests" || tab === "media") && (
              <>
                {tab === "requests" && (
                  <Toolbar counts={counts} filters={filters} setFilter={setFilter} visible={visible} searchRef={searchRef} />
                )}
                <div className="flex-1 flex lg:h-[calc(100dvh-8.5rem)] lg:min-h-0">
                  <section className="flex-1 min-w-0 lg:overflow-y-auto" aria-label={tab === "media" ? "Media" : "Requests"}>
                    {listed.length === 0 ? (
                      <div className="p-10 text-center text-sm text-zinc-500 space-y-3">
                        <div>{tab === "media" ? "Nothing to preview." : "Nothing matches."}</div>
                        {tab === "requests" && (
                          <button
                            type="button"
                            onClick={() => setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view }))}
                            className="h-8 px-3 rounded-md border border-edge text-xs text-zinc-300 hover:bg-white/5"
                          >
                            Clear filters
                          </button>
                        )}
                      </div>
                    ) : tab === "media" || filters.view === "grid" ? (
                      <Gallery entries={listed} activeId={activeId} onSelect={setActiveId} />
                    ) : (
                      <RequestList entries={listed} activeId={activeId} onSelect={setActiveId} />
                    )}
                  </section>

                  <aside
                    aria-label="Request details"
                    className={`${active ? "fixed inset-0 z-30" : "hidden"} bg-desk overflow-y-auto p-5
                      lg:static lg:z-auto lg:block lg:w-[420px] xl:w-[480px] lg:shrink-0 lg:border-l lg:border-edge lg:bg-win/60`}
                  >
                    {active ? (
                      <RequestDetail entry={active} onClose={() => setActiveId(null)} />
                    ) : (
                      <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-500 text-sm">
                        <MousePointerClick size={18} />
                        Pick one to look closer
                      </div>
                    )}
                  </aside>
                </div>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
