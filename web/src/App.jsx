import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, RotateCw, Waves } from "lucide-react";
import { useScan } from "./hooks/useScan.js";
import { UrlForm } from "./components/UrlForm.jsx";
import { ScanTerminal } from "./components/ScanTerminal.jsx";
import { EmptyState } from "./components/EmptyState.jsx";
import { SummaryBar, Toolbar } from "./components/Toolbar.jsx";
import { Gallery, RequestList } from "./components/ResultsList.jsx";
import { RequestDetail } from "./components/RequestDetail.jsx";
import { baseDomain, clearHistory, downloadJson, hostOf, loadHistory, normalizeUrl, pushHistory } from "./lib.js";

export default function App() {
  const { status, data, error, run } = useScan();
  const [input, setInput] = useState("");
  const [target, setTarget] = useState("");
  const [history, setHistory] = useState(loadHistory);

  const [group, setGroup] = useState("all");
  const [query, setQuery] = useState("");
  const [thirdOnly, setThirdOnly] = useState(false);
  const [view, setView] = useState("list");
  const [activeId, setActiveId] = useState(null);

  const urlRef = useRef(null);
  const searchRef = useRef(null);

  function scan(raw) {
    const url = normalizeUrl(raw);
    if (!url) return;
    setInput(url);
    setTarget(url);
    setGroup("all");
    setQuery("");
    setThirdOnly(false);
    setActiveId(null);
    window.history.replaceState(null, "", `?url=${encodeURIComponent(url)}`);
    run(url);
  }

  // Deep link: /?url=example.com starts a scan on load (ref guards StrictMode's double run).
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const initial = new URLSearchParams(window.location.search).get("url");
    if (initial) scan(initial);
    else urlRef.current?.focus();
    // eslint-disable-next-line react/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status === "success") setHistory(pushHistory({ url: target, total: data.total, at: Date.now() }));
    // eslint-disable-next-line react/exhaustive-deps
  }, [data]);

  const targetBase = baseDomain(hostOf(target));
  const entries = useMemo(() => {
    if (!data) return [];
    let id = 0;
    return Object.entries(data.groups).flatMap(([g, items]) =>
      items.map((e) => ({ ...e, id: id++, group: g, thirdParty: baseDomain(hostOf(e.url)) !== targetBase })),
    );
  }, [data, targetBase]);

  const counts = useMemo(() => {
    const c = { all: entries.length };
    for (const e of entries) c[e.group] = (c[e.group] ?? 0) + 1;
    return c;
  }, [entries]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter(
      (e) =>
        (group === "all" || e.group === group) &&
        (!thirdOnly || e.thirdParty) &&
        (!q || e.url.toLowerCase().includes(q) || e.type.includes(q) || (e.contentType ?? "").includes(q)),
    );
  }, [entries, group, thirdOnly, query]);

  const active = entries.find((e) => e.id === activeId) ?? null;

  // Keyboard: / search, ↑↓ / j k move, Esc close.
  useEffect(() => {
    function onKey(e) {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === "Escape") {
        if (typing) e.target.blur();
        else setActiveId(null);
        return;
      }
      if (typing || status !== "success") return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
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
  }, [visible, activeId, status]);

  const host = hostOf(target);

  return (
    <div className="h-dvh flex flex-col bg-canvas text-zinc-100 font-body">
      <header className="shrink-0 border-b border-border px-4 py-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <button
            type="button"
            onClick={() => {
              window.history.replaceState(null, "", "/");
              window.location.reload();
            }}
            className="flex items-center gap-2 shrink-0 text-left"
            aria-label="Sluicify home"
          >
            <span className="size-7 rounded-md bg-cyan-300/10 text-cyan-200 flex items-center justify-center">
              <Waves size={16} />
            </span>
            <span className="font-display text-lg font-semibold tracking-tight">Sluicify</span>
          </button>
          <div className="flex-1 sm:max-w-2xl sm:ml-auto">
            <UrlForm ref={urlRef} value={input} onChange={setInput} onSubmit={scan} loading={status === "loading"} />
          </div>
        </div>
      </header>

      <main className="flex-1 min-h-0 flex flex-col">
        {status === "idle" && (
          <EmptyState history={history} onPick={scan} onClearHistory={() => setHistory(clearHistory())} />
        )}

        {status === "loading" && (
          <div className="flex-1 flex items-center justify-center p-6">
            <ScanTerminal url={host} />
          </div>
        )}

        {status === "error" && (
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

        {status === "success" && data && (
          <>
            <SummaryBar
              data={data}
              host={host}
              onRescan={() => scan(target)}
              onExport={() =>
                downloadJson(
                  { url: data.url, scannedAt: data.scannedAt, total: data.total, requests: entries },
                  `sluicify-${host}-${data.scannedAt.slice(0, 10)}.json`,
                )
              }
            />
            <Toolbar
              counts={counts}
              group={group}
              setGroup={setGroup}
              query={query}
              setQuery={setQuery}
              searchRef={searchRef}
              thirdOnly={thirdOnly}
              setThirdOnly={setThirdOnly}
              view={view}
              setView={setView}
            />
            <div className="flex-1 min-h-0 flex">
              <section className="flex-1 min-w-0 overflow-y-auto" aria-label="Requests">
                {visible.length === 0 ? (
                  <div className="p-10 text-center text-sm text-zinc-600">No requests match these filters.</div>
                ) : view === "grid" ? (
                  <Gallery entries={visible} activeId={activeId} onSelect={setActiveId} />
                ) : (
                  <RequestList entries={visible} activeId={activeId} onSelect={setActiveId} />
                )}
              </section>

              <aside
                aria-label="Request details"
                className={`${active ? "fixed inset-0 z-30" : "hidden"} bg-canvas overflow-y-auto p-5
                  lg:static lg:z-auto lg:block lg:w-[420px] xl:w-[480px] lg:shrink-0 lg:border-l lg:border-border lg:bg-[#0a0a0c]`}
              >
                <RequestDetail entry={active} thirdParty={active?.thirdParty} onClose={() => setActiveId(null)} />
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
