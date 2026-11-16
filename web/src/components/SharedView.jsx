import { useEffect, useMemo, useState } from "react";
import { Eye, Loader2, MousePointerClick } from "lucide-react";
import { api } from "../api.js";
import { useStickyBar } from "../hooks/useStickyBar.js";
import { Window } from "./Window.jsx";
import { Verdict } from "./Verdict.jsx";
import { Toolbar, TABS } from "./Toolbar.jsx";
import { Gallery, RequestList } from "./ResultsList.jsx";
import { RequestDetail } from "./RequestDetail.jsx";
import { DEFAULT_FILTERS, filterEntries, formatDate, hostOf, plural, previewKind, timeAgo, timeLeft } from "../lib.js";

const STATES = {
  invalid: ["This link isn't complete", "Check you copied the whole address, including the part after #."],
  missing: ["This link doesn't exist", "It may have been deleted, or the scan it showed was removed."],
  revoked: ["This link was turned off", "Whoever shared it revoked it."],
  expired: ["This link has expired", "Shared scans only last a limited time."],
  unavailable: ["Couldn't load this right now", "Try again in a moment."],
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
      <div className="flex-1 grid place-items-center text-muted">
        <Loader2 className="motion-safe:animate-spin" aria-label="Loading shared scan" />
      </div>
    );
  }
  if (state.status !== "active") {
    const [title, line] = STATES[state.status];
    return (
      <div className="flex-1 grid place-items-center p-6">
        <Window title="Shared report" className="w-full max-w-md" bodyClassName="p-6 text-center">
          <h1 className="font-display text-xl font-semibold tracking-tight text-ink">{title}</h1>
          <p className="mt-2 text-sm text-muted">{line}</p>
          <a href="/" className="btn-primary mt-5">
            Scan your own
          </a>
        </Window>
      </div>
    );
  }
  return <SharedScan share={state.share} />;
}

function SharedScan({ share }) {
  const host = share.url?.url ? hostOf(share.url.url) || "this page" : "this page";
  const [tab, setTab] = useState("verdict");
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [activeId, setActiveId] = useState(null);
  const [previews, setPreviews] = useState(false);
  const barRef = useStickyBar();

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
    scannedAt: new Date(share.capturedAt).toISOString(),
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
    document.title = `Shared report: ${host} · Sluicify`;
  }, [host]);

  return (
    <div className="flex-1 flex flex-col">
      <div ref={barRef} className="sticky top-0 z-20 flex flex-wrap items-end gap-x-6 gap-y-2 px-4 sm:px-8 pt-3 border-b border-border bg-desk/95 backdrop-blur">
        <div className="min-w-0 pb-2.5">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="shrink-0 font-mono text-xs font-medium text-accent">Shared report</span>
            <span className="font-display text-base font-semibold tracking-tight text-ink truncate">{host}</span>
          </div>
          <div className="font-mono text-xs text-muted" title={`Scanned ${formatDate(share.capturedAt)}; link ends ${formatDate(share.expiresAt)}`}>
            Scanned {timeAgo(new Date(share.capturedAt).toISOString())} · link ends {timeLeft(share.expiresAt)}
            {share.sharedBy ? ` · shared by ${share.sharedBy} (name set by sender)` : ""}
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
              className={`shrink-0 px-3.5 py-2.5 font-display text-sm font-semibold border-b-2 transition-colors duration-150
                ${tab === key ? "text-ink border-accent" : "text-muted border-transparent hover:text-ink"}`}
            >
              {label}
              {tabCounts[key] != null && <span className="ml-1.5 font-mono text-xs text-faint tabular-nums">{tabCounts[key]}</span>}
            </button>
          ))}
        </nav>
        <a href="/" className="btn-primary ml-auto mb-2 !h-9">
          Scan your own
        </a>
      </div>

      {tab === "verdict" && (
        <Verdict
          data={data}
          entries={entries}
          host={host}
          onRequests={showRequests}
          onTab={setTab}
        />
      )}

      {tab === "cookies" && (
        <div className="flex-1 px-4 sm:px-8 py-8">
          <Window title={`Cookies: ${share.cookies.total}`} right={`${share.cookies.thirdParty} from other sites`} className="max-w-3xl mx-auto" bodyClassName="p-5 space-y-4 text-sm">
            <p className="text-ink">
              {plural(share.cookies.total, "cookie")}, {share.cookies.thirdParty} from other companies.
            </p>
            {share.cookies.domains.length > 0 && (
              <ul className="border-t border-border">
                {share.cookies.domains.map((d) => (
                  <li key={d} className="border-b border-border py-2 font-mono text-xs text-ink">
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
          <div className="flex-1 flex lg:items-start">
            <section className="flex-1 min-w-0" aria-label={tab === "media" ? "Media" : "Requests"}>
              {tab === "media" && !previews ? (
                <div className="p-6">
                  <Window title={`Media: ${media.length}`} className="max-w-xl" bodyClassName="p-5 space-y-3 text-sm text-ink">
                    <p>
                      Loads from {mediaHosts.slice(0, 2).join(", ") || "the original sites"}
                      {mediaHosts.length > 2 ? ` and ${mediaHosts.length - 2} more` : ""}, which can see your IP.
                    </p>
                    <button
                      type="button"
                      onClick={() => setPreviews(true)}
                      className="btn-secondary"
                    >
                      <Eye size={14} aria-hidden /> Load previews
                    </button>
                  </Window>
                </div>
              ) : listed.length === 0 ? (
                <div className="p-10 text-center text-sm text-muted">{tab === "media" ? "Nothing to preview." : "Nothing matches."}</div>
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
                lg:sticky lg:top-[var(--bar-h,4.5rem)] lg:max-h-[calc(100dvh-var(--bar-h,4.5rem))] lg:z-10 lg:block lg:w-[420px] xl:w-[480px] lg:shrink-0 lg:border-l lg:border-border lg:bg-surface`}
            >
              {active ? (
                <RequestDetail entry={active} onClose={() => setActiveId(null)} shared previews={previews} onPreviews={() => setPreviews(true)} />
              ) : (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-muted text-sm">
                  <MousePointerClick size={18} aria-hidden />
                  Pick a request to look closer
                </div>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
