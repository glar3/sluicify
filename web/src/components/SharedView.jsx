import { useEffect, useMemo, useState } from "react";
import { Eye, Loader2, MousePointerClick } from "lucide-react";
import { api } from "../api.js";
import { Window } from "./Window.jsx";
import { Verdict } from "./Verdict.jsx";
import { Toolbar, TABS } from "./Toolbar.jsx";
import { Gallery, RequestList } from "./ResultsList.jsx";
import { RequestDetail } from "./RequestDetail.jsx";
import { DEFAULT_FILTERS, filterEntries, formatDate, hostOf, plural, previewKind, timeAgo, timeLeft } from "../lib.js";

const STATES = {
  invalid: ["this link isn't complete", "Check you copied the whole address, including the part after #."],
  missing: ["this link doesn't exist", "It may have been deleted, or the scan it showed was removed."],
  revoked: ["this link was turned off", "Whoever shared it revoked it."],
  expired: ["this link has expired", "Shared scans only last a limited time."],
  unavailable: ["couldn't load this right now", "Try again in a moment."],
};

const shareId = () => window.location.hash.slice(1);
const validId = (id) => /^[A-Za-z0-9_-]{22}$/.test(id);

// /s#<id>: a frozen, read-only copy someone shared. Reading it never scans.
export function SharedView() {
  const [state, setState] = useState(() => ({ status: validId(shareId()) ? "loading" : "invalid" }));

  useEffect(() => {
    // noindex is in the response headers; this covers crawlers that only read the page.
    const meta = Object.assign(document.createElement("meta"), { name: "robots", content: "noindex, nofollow" });
    document.head.append(meta);
    const id = shareId();
    if (validId(id)) {
      api
        .viewShare(id)
        .then((data) => setState({ status: "active", share: data.share }))
        .catch((err) => setState({ status: STATES[err.data?.status] ? err.data.status : "unavailable" }));
    }
    // Pasting another share link into this tab only changes the #id, which
    // doesn't load a new page; start over so it shows the right share.
    const onHash = () => window.location.reload();
    window.addEventListener("hashchange", onHash);
    return () => {
      meta.remove();
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  if (state.status === "loading") {
    return (
      <div className="flex-1 grid place-items-center text-zinc-500">
        <Loader2 className="animate-spin" aria-label="Loading shared scan" />
      </div>
    );
  }
  if (state.status !== "active") {
    const [title, line] = STATES[state.status];
    return (
      <div className="flex-1 grid place-items-center p-6">
        <Window title="shared report" className="w-full max-w-md" bodyClassName="p-6 text-center">
          <h1 className="font-display text-xl">{title}</h1>
          <p className="mt-2 text-sm text-zinc-400">{line}</p>
          <a href="/" className="mt-5 inline-flex h-10 px-4 items-center rounded-xl bg-cyan-200 text-[#062a30] font-display font-bold hover:bg-cyan-100 active:scale-[.97] transition-transform duration-[120ms]">
            scan a page yourself
          </a>
        </Window>
      </div>
    );
  }
  return <SharedScan share={state.share} />;
}

// A paper tag taped to the report: who passed it along (if they said), and
// that the name is theirs to choose.
function PassedAlongTag({ sharedBy }) {
  return (
    <div className="relative z-20 -mb-2 ml-4 sm:ml-8 inline-block lg:-rotate-[3deg]">
      <div className="rounded-sm bg-amber-100 px-3 py-1.5 text-zinc-900 shadow-[0_10px_20px_-8px_rgba(0,0,0,0.7)]">
        <div className="font-mono text-[11px] uppercase tracking-[0.08em]">passed along</div>
        <div className="font-display text-sm leading-tight">
          {sharedBy ? <>from {sharedBy}</> : <>from someone</>}
        </div>
        {sharedBy && <div className="font-mono text-[10px] text-zinc-600">name chosen by the sender, not verified</div>}
      </div>
    </div>
  );
}

function SharedScan({ share }) {
  const host = share.url?.url ? hostOf(share.url.url) || "this page" : "this page";
  const [tab, setTab] = useState("verdict");
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [activeId, setActiveId] = useState(null);
  const [previews, setPreviews] = useState(false);

  // The shared copy, in the shape the owner's screens read.
  const entries = useMemo(
    () =>
      share.requests.map((r, id) => ({
        ...r,
        id,
        contentType: r.mime,
        trackerCloaked: r.cloaked,
        error: r.failed,
      })),
    [share.requests],
  );
  const data = {
    report: share.report,
    screenshot: share.screenshot,
    finalUrl: share.finalHost ? `https://${share.finalHost}/` : "",
    total: share.total,
    cookies: share.cookies,
  };
  const counts = useMemo(() => {
    const c = { all: entries.length };
    for (const e of entries) c[e.group] = (c[e.group] ?? 0) + 1;
    return c;
  }, [entries]);
  const media = entries.filter((e) => previewKind(e));
  const visible = filterEntries(entries, filters);
  const listed = tab === "media" ? media : visible;
  const active = entries.find((e) => e.id === activeId) ?? null;
  const mediaHosts = [...new Set(media.map((e) => hostOf(e.url)).filter(Boolean))];
  const tabCounts = { requests: entries.length, media: media.length, cookies: share.cookies.total };

  function showRequests(patch) {
    setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view, ...patch }));
    setActiveId(null);
    setTab("requests");
    window.scrollTo({ top: 0 });
  }

  useEffect(() => {
    document.title = `Shared: ${host} · Sluicify`;
  }, [host]);

  return (
    // A warmer desk than your own results, so it's clear this came from someone.
    <div className="flex-1 flex flex-col bg-[radial-gradient(ellipse_at_top,rgba(251,191,36,0.07),transparent_55%)]">
      <div className="sticky top-0 z-20 flex flex-wrap items-end gap-x-6 gap-y-2 px-4 sm:px-8 pt-3 border-b border-edge bg-desk/90 backdrop-blur">
        <div className="min-w-0 pb-2.5">
          <div className="font-display text-base text-zinc-100 truncate">{host}</div>
          <div className="font-mono text-[11px] text-zinc-500" title={`Captured ${formatDate(share.capturedAt)}; link ends ${formatDate(share.expiresAt)}`}>
            shared copy · captured {timeAgo(new Date(share.capturedAt).toISOString())} · link ends {timeLeft(share.expiresAt)}
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto -mb-px order-last w-full sm:order-none sm:w-auto" aria-label="Report views">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setActiveId(null);
              }}
              aria-current={tab === key ? "page" : undefined}
              className={`shrink-0 px-3.5 py-2.5 font-display text-sm font-semibold border-b-2 transition-colors
                ${tab === key ? "text-zinc-50 border-amber-200" : "text-zinc-500 border-transparent hover:text-zinc-200"}`}
            >
              {label}
              {tabCounts[key] != null && <span className="ml-1.5 font-mono text-[11px] text-zinc-500">{tabCounts[key]}</span>}
            </button>
          ))}
        </nav>
        <a
          href="/"
          className="ml-auto mb-2 inline-flex items-center h-8 px-3 rounded-md bg-cyan-200 text-[#062a30] text-xs font-display font-bold hover:bg-cyan-100 active:scale-[.97] transition-transform duration-[120ms]"
        >
          scan your own
        </a>
      </div>

      {tab === "verdict" && (
        <Verdict
          data={data}
          entries={entries}
          host={host}
          onRequests={showRequests}
          onTab={setTab}
          title={`shared report — ${host}`}
          tag={<PassedAlongTag sharedBy={share.sharedBy} />}
        />
      )}

      {tab === "cookies" && (
        <div className="flex-1 px-4 sm:px-8 py-8">
          <Window title={`cookies — ${share.cookies.total}`} right={`${share.cookies.thirdParty} from other sites`} className="max-w-3xl mx-auto" bodyClassName="p-5 space-y-4 text-sm">
            <p className="text-zinc-300">
              The page set {plural(share.cookies.total, "cookie")}, {share.cookies.thirdParty} of them for other companies. Names
              and values aren&apos;t shared.
            </p>
            {share.cookies.domains.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {share.cookies.domains.map((d) => (
                  <li key={d} className="h-7 px-2.5 inline-flex items-center rounded-md border border-edge font-mono text-xs text-amber-100">
                    {d}
                  </li>
                ))}
              </ul>
            )}
          </Window>
        </div>
      )}

      {(tab === "requests" || tab === "media") && (
        <>
          {tab === "requests" && <Toolbar counts={counts} filters={filters} setFilter={(p) => setFilters((f) => ({ ...f, ...p }))} visible={visible} />}
          <div className="flex-1 flex lg:h-[calc(100dvh-8.5rem)] lg:min-h-0">
            <section className="flex-1 min-w-0 lg:overflow-y-auto" aria-label={tab === "media" ? "Media" : "Requests"}>
              {tab === "media" && !previews ? (
                <div className="p-6">
                  <Window title={`media — ${media.length}`} className="max-w-xl" bodyClassName="p-5 space-y-3 text-sm text-zinc-300">
                    <p>
                      Previews load straight from {mediaHosts.slice(0, 3).join(", ") || "the sites that host them"}
                      {mediaHosts.length > 3 ? ` and ${mediaHosts.length - 3} more` : ""}, which can see your IP address. Links like
                      these often expire, so some may not load.
                    </p>
                    <button
                      type="button"
                      onClick={() => setPreviews(true)}
                      className="h-9 px-3 rounded-lg border border-zinc-600 text-sm font-semibold text-zinc-100 hover:border-zinc-400 inline-flex items-center gap-2 active:scale-[.97] transition-transform duration-[120ms]"
                    >
                      <Eye size={14} aria-hidden /> load previews
                    </button>
                  </Window>
                </div>
              ) : listed.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500">{tab === "media" ? "Nothing to preview." : "Nothing matches."}</div>
              ) : tab === "media" || filters.view === "grid" ? (
                previews ? (
                  <Gallery entries={listed} activeId={activeId} onSelect={setActiveId} />
                ) : (
                  <RequestList entries={listed} activeId={activeId} onSelect={setActiveId} />
                )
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
                <RequestDetail entry={active} onClose={() => setActiveId(null)} shared previews={previews} onPreviews={() => setPreviews(true)} />
              ) : (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-500 text-sm">
                  <MousePointerClick size={18} aria-hidden />
                  pick one to look closer
                </div>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
