import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "../api.js";
import { useStickyBar } from "../hooks/useStickyBar.js";
import { useSiteConfig } from "../hooks/useSiteConfig.js";
import { MiniFace, Window } from "./Window.jsx";
import { Verdict } from "./Verdict.jsx";
import { Toolbar, TABS } from "./Toolbar.jsx";
import { Gallery, RequestList } from "./ResultsList.jsx";
import { RequestDetail } from "./RequestDetail.jsx";
import { DEFAULT_FILTERS, filterEntries, formatDate, hostOf, plural, previewKind, timeAgo, timeLeft } from "../lib.js";
import { Button, TabBar } from "glisse";
import { slots } from "./settings/ui.jsx";

const STATES = {
  invalid: ["This link isn't complete", "Check you copied the whole address, including the part after #."],
  missing: ["This link doesn't exist"],
  revoked: ["This link was turned off"],
  expired: ["This link has expired"],
  unavailable: ["Couldn't load this right now, try again in a moment"],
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
        <section className="win flex w-full max-w-md flex-col items-center gap-4 p-6 text-center">
          <MiniFace className="size-6 text-accent" />
          <h1 className="text-[15px] font-medium text-ink">{title}</h1>
          {line && <p className="text-sm text-muted">{line}</p>}
          {state.status === "unavailable" ? (
            <Button variant="filled" type="button" onClick={() => window.location.reload()}>
              Try again
            </Button>
          ) : (
            <a href="/" className="btn-primary h-11">
              Scan your own
            </a>
          )}
        </section>
      </div>
    );
  }
  return <SharedScan share={state.share} />;
}

function SharedScan({ share }) {
  const { contactEmail } = useSiteConfig();
  // The share link lives in the #fragment, so the report has to carry the whole address.
  const reportHref = contactEmail
    ? `mailto:${contactEmail}?subject=${encodeURIComponent("Report a shared Sluicify page")}&body=${encodeURIComponent(`I want to report this page:
${window.location.href}

Why:
`)}`
    : null;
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
            <span className="shrink-0 font-mono text-xs font-medium text-muted">Shared report</span>
            <span className="font-display text-base font-semibold tracking-tight text-ink truncate">{host}</span>
          </div>
          <div className="font-mono text-xs text-muted" title={`Scanned ${formatDate(share.capturedAt)}; link ends ${formatDate(share.expiresAt)}`}>
            Scanned {timeAgo(new Date(share.capturedAt).toISOString())} · link ends {timeLeft(share.expiresAt)}
            {share.sharedBy ? ` · shared by ${share.sharedBy} (name set by sender)` : ""}
            {reportHref && (
              <>
                {" · "}
                <a href={reportHref} className="underline underline-offset-2 hover:text-ink">
                  Report this page
                </a>
              </>
            )}
          </div>
        </div>
        <div className="order-last w-full pb-1 sm:order-none sm:w-auto sm:pb-0">
          <TabBar
            aria-label="Report views"
            items={TABS.map(([key, label]) => ({
              value: key,
              label: (
                <>
                  {label}
                  {tabCounts[key] != null && <span className="ml-1.5 font-mono text-xs text-faint tabular-nums">{tabCounts[key]}</span>}
                </>
              ),
            }))}
            value={tab}
            onValueChange={(key) => {
              setTab(key);
              setActiveId(null);
            }}
            style={slots(TABS.map(([key, label]) => `${label} ${tabCounts[key] ?? ""}`), 32)}
          />
        </div>
        <a href="/" className="btn-primary ml-auto mb-2 !h-11 sm:!h-9">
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
        <div className="flex-1 px-4 py-6 sm:px-8 sm:py-12">
          {share.cookies.thirdParty > 0 ? (
            <Window title={`${share.cookies.thirdParty} of ${share.cookies.total} from other sites`} className="mx-auto max-w-3xl">
              {share.cookies.domains.length > 0 ? (
                <ul className="divide-y divide-border/60">
                  {share.cookies.domains.map((d) => (
                    <li key={d} className="flex min-h-11 items-center px-4 font-mono text-[13px] text-ink">
                      {d}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-3 text-sm text-muted">The domains were not shared.</p>
              )}
            </Window>
          ) : (
            <div className="win mx-auto flex max-w-md flex-col items-center gap-4 p-6 text-center">
              <MiniFace className="size-6 text-accent" />
              <p className="text-[15px] text-ink">
                {share.cookies.total ? `All ${plural(share.cookies.total, "cookie")} came from this site.` : "This page set no cookies."}
              </p>
            </div>
          )}
        </div>
      )}

      {(tab === "requests" || tab === "media") && (
        <>
          {tab === "requests" && <Toolbar counts={counts} filters={filters} setFilter={(p) => setFilters((f) => ({ ...f, ...p }))} visible={visible} />}
          <div className="flex-1 flex lg:items-start">
            <section className="flex-1 min-w-0" aria-label={tab === "media" ? "Media" : "Requests"}>
              {tab === "media" && !previews ? (
                <div className="p-4 sm:p-6">
                  <div className="win flex max-w-xl flex-col items-start gap-4 p-6 text-sm text-ink">
                    <p>
                      Loads from {mediaHosts.slice(0, 2).join(", ") || "the original sites"}
                      {mediaHosts.length > 2 ? ` and ${mediaHosts.length - 2} more` : ""}, which can see your IP.
                    </p>
                    <Button type="button" onClick={() => setPreviews(true)}>
                      Load previews
                    </Button>
                  </div>
                </div>
              ) : listed.length === 0 ? (
                <div className="p-12 text-center text-sm text-muted">{tab === "media" ? "Nothing to preview." : "Nothing matches."}</div>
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
              className={`${active ? "fixed inset-0 z-30" : "hidden"} bg-desk overflow-y-auto p-4 sm:p-6
                lg:sticky lg:top-[var(--bar-h,4.5rem)] lg:max-h-[calc(100dvh-var(--bar-h,4.5rem))] lg:z-10 lg:block lg:w-[420px] xl:w-[480px] lg:shrink-0 lg:border-l lg:border-border lg:bg-surface`}
            >
              {active ? (
                <RequestDetail entry={active} onClose={() => setActiveId(null)} shared previews={previews} onPreviews={() => setPreviews(true)} />
              ) : (
                <div className="h-full flex items-center justify-center text-muted text-sm">Pick one to look closer</div>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
