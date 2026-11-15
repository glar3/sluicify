import { useEffect, useMemo, useRef, useState } from "react";
import { MousePointerClick, RotateCw } from "lucide-react";
import { useScan } from "./hooks/useScan.js";
import { useMe } from "./hooks/useMe.js";
import { api } from "./api.js";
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
import { AccountMenu } from "./components/AccountMenu.jsx";
import { ACCOUNT_PAGES, AccountShell } from "./components/AccountPages.jsx";
import { ShareDialog } from "./components/ShareDialog.jsx";
import { SharedView } from "./components/SharedView.jsx";
import {
  ANON_DAYS,
  SORTS,
  clearHistory,
  downloadJson,
  dropLocal,
  hostOf,
  isProblem,
  loadHistory,
  loadLocal,
  loadUi,
  makeThumb,
  migrateLegacyLocal,
  normalizeUrl,
  partitionOf,
  previewKind,
  pushHistory,
  safeHref,
  saveLocal,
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

const TAB_KEYS = new Set(["verdict", "requests", "media", "cookies"]);
const DAY = 24 * 60 * 60 * 1000;
const PATH = window.location.pathname;

export default function App() {
  const { me } = useMe();
  if (PATH === "/s") return <Shell me={me}>{() => <SharedView />}</Shell>;
  if (ACCOUNT_PAGES[PATH]) return <Shell me={me}>{() => <AccountShell path={PATH} me={me} />}</Shell>;
  return <Scanner me={me} />;
}

// Header and page frame shared by every view.
function Shell({ me, busy = false, form, children }) {
  return (
    <div className="min-h-dvh flex flex-col text-zinc-100 font-body">
      <header className="relative z-30 shrink-0 h-16 flex items-center gap-3 sm:gap-4 px-4 sm:px-8 border-b border-edge bg-desk/80 backdrop-blur">
        <a href="/" onClick={() => saveUi(null)} className="flex items-center gap-2 shrink-0" aria-label="Sluicify home">
          <Logo busy={busy} className="size-8" />
          <span className="font-display text-xl font-semibold tracking-tight hidden sm:inline">sluicify</span>
        </a>
        {form && <div className="flex-1 min-w-0 max-w-xl ml-auto">{form}</div>}
        <nav className={`gap-4 text-sm text-zinc-500 shrink-0 ${form ? "hidden lg:flex" : "flex ml-auto"}`} aria-label="About Sluicify">
          <a href="/about" className="hover:text-zinc-200">
            About
          </a>
          <a href="/privacy" className="hover:text-zinc-200">
            Privacy
          </a>
        </nav>
        <AccountMenu me={me} />
      </header>
      <main className="flex-1 flex flex-col overflow-x-clip">{children()}</main>
    </div>
  );
}

function Scanner({ me }) {
  const { status, data, error, run, restore, fail } = useScan();
  const user = me?.user ?? null;
  const partition = partitionOf(user);
  const [input, setInput] = useState("");
  const [target, setTarget] = useState("");
  const [history, setHistory] = useState(loadHistory);
  const [recent, setRecent] = useState(null); // the account's latest scans, from the server
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [activeId, setActiveId] = useState(null);
  const [tab, setTab] = useState("verdict");
  const [sharing, setSharing] = useState(false);
  // "scan" | "saved" | "local" | "offline": where the shown result came from.
  const [source, setSource] = useState("scan");
  // /about, /privacy, /acceptable-use show a page instead of the scanner.
  const [infoPath, setInfoPath] = useState(() => (PAGES[PATH] ? PATH : null));
  // ?scan= and ?url= are looked up first; show nothing until we know.
  const [booting, setBooting] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return !infoPath && (q.has("url") || q.has("scan"));
  });

  const urlRef = useRef(null);
  const searchRef = useRef(null);

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));

  // Point the page at a result with a fresh view; a scan or a stored copy follows.
  function select(url, scanId) {
    setInput(url);
    setTarget(url);
    setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view }));
    setActiveId(null);
    setTab("verdict");
    setInfoPath(null);
    const q = scanId ? `scan=${encodeURIComponent(scanId)}` : `url=${encodeURIComponent(url)}`;
    window.history.replaceState(null, "", `/?${q}`);
  }

  // Bring back this tab's filters and tab if it was looking at the same thing.
  function restoreView(key) {
    const ui = loadUi();
    if (ui?.target !== key) return;
    setFilters({ ...DEFAULT_FILTERS, ...ui.filters });
    setActiveId(ui.activeId ?? null);
    if (TAB_KEYS.has(ui.tab)) setTab(ui.tab);
  }

  // options.rescan: scan again even if a fresh saved copy exists.
  function scan(raw, options) {
    const url = normalizeUrl(raw);
    if (!url) return;
    select(url);
    setSource("scan");
    run(url, options);
  }

  // A scan saved in the account: read it from the server. Never scans.
  async function openSaved(scanId, { keepView = false } = {}) {
    try {
      const saved = await api.getScan(scanId);
      select(saved.url, scanId);
      if (keepView) restoreView(scanId);
      setSource("saved");
      restore(saved);
      saveLocal(partition, scanId, saved, saved.expiresAt);
    } catch (err) {
      if (err.offline) {
        const copy = await loadLocal(partition, scanId);
        if (copy) {
          select(copy.url, scanId);
          setSource("offline");
          return restore(copy);
        }
      } else {
        dropLocal(partition, scanId);
      }
      fail(err.status === 401 ? "Sign in to open your saved scans." : err.message);
    }
  }

  // A device copy (signed out, or a scan that wasn't saved to the account).
  // Scans only when there's no copy left.
  async function openLocal(url, { keepView = false } = {}) {
    const copy = await loadLocal(partition, url);
    if (!copy) return scan(url);
    select(url);
    if (keepView) restoreView(url);
    setSource("local");
    restore(copy);
  }

  // Jump from the verdict to the evidence in the Requests view.
  function showRequests(patch) {
    setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view, ...patch }));
    setActiveId(null);
    setTab("requests");
    window.scrollTo({ top: 0 });
  }

  // On load: ?scan=<id> reopens a saved scan and ?url= a device copy, so a
  // refresh never rescans. Waits until we know who's signed in.
  const started = useRef(false);
  useEffect(() => {
    if (me === undefined || started.current) return; // StrictMode runs effects twice in dev
    started.current = true;
    migrateLegacyLocal();
    if (infoPath) return; // an info page: don't restore or start a scan
    const q = new URLSearchParams(window.location.search);
    const done = () => setBooting(false);
    if (q.get("scan")) {
      if (!user) {
        done();
        return fail("Sign in to open your saved scans.");
      }
      return void openSaved(q.get("scan"), { keepView: true }).finally(done);
    }
    if (q.get("url")) return void openLocal(normalizeUrl(q.get("url")), { keepView: true }).finally(done);
    urlRef.current?.focus();
    // eslint-disable-next-line react/exhaustive-deps
  }, [me]);

  // The account's recent scans for the start page.
  useEffect(() => {
    if (!user || status !== "idle") return;
    api.scans().then(setRecent, () => setRecent([]));
  }, [user, status]);

  // A new result: saved to the account (the server did that) or kept on this device.
  useEffect(() => {
    if (status !== "success" || source !== "scan") return;
    if (data.id) {
      window.history.replaceState(null, "", `/?scan=${encodeURIComponent(data.id)}`);
      saveLocal(partition, data.id, data, data.expiresAt);
      return;
    }
    saveLocal(partition, target, data, Date.now() + ANON_DAYS * DAY, 8); // matches the 8 recent cards
    if (user) return; // not saved to the account (history full): device copy only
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
    if (status === "success") saveUi({ target: data?.id ?? target, filters, activeId, tab });
  }, [data, target, filters, activeId, tab, status]);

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

  const recentCards = user
    ? (recent ?? []).map((r) => ({
        key: r.id,
        url: r.url,
        at: r.capturedAt,
        total: r.total,
        grade: r.grade,
        trackers: r.trackers,
        thumb: `/api/scans/${encodeURIComponent(r.id)}/screenshot`,
      }))
    : history;

  return (
    <Shell
      me={me}
      busy={status === "loading"}
      form={!idle && !infoPath ? <UrlForm value={input} onChange={setInput} onSubmit={scan} loading={status === "loading"} /> : null}
    >
      {() => (
        <>
        {infoPath && <InfoPage path={infoPath} />}

        {idle && (
          <StartDesk
            urlRef={urlRef}
            input={input}
            setInput={setInput}
            onScan={scan}
            onOpen={(key) => (user ? openSaved(key) : openLocal(key))}
            history={recentCards}
            onClearHistory={user ? null : () => setHistory(clearHistory())}
            deviceOnly={user ? history : []}
            onForgetDevice={() => setHistory(clearHistory())}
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
              <div role="alert" className="mt-2 text-sm text-zinc-400">
                {error}
              </div>
              {target && (
                <button
                  type="button"
                  onClick={() => scan(target)}
                  className="mt-5 inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-edge text-sm text-zinc-200 hover:bg-white/5"
                >
                  <RotateCw size={14} /> Try again
                </button>
              )}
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
              source={source}
              signedIn={Boolean(user)}
              onRescan={() => scan(data.url ?? target, { rescan: true })}
              onShare={user && data.saved && source !== "offline" ? () => setSharing(true) : null}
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
            {sharing && <ShareDialog scan={data} me={me} open={sharing} onOpenChange={setSharing} />}
          </>
        )}
        </>
      )}
    </Shell>
  );
}
