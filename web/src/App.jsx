import { useEffect, useMemo, useRef, useState } from "react";
import { errorAction, useScan } from "./hooks/useScan.js";
import { useMe } from "./hooks/useMe.js";
import { useSiteConfig } from "./hooks/useSiteConfig.js";
import { CaptureOptIn } from "./components/response/CaptureOptIn.jsx";
import { CaptureNotice } from "./components/response/CaptureNotice.jsx";
import { offersCapture } from "./response/state.js";
import { api } from "./api.js";
import { UrlForm } from "./components/UrlForm.jsx";
import { ScanTerminal } from "./components/ScanTerminal.jsx";
import { StartDesk } from "./components/StartDesk.jsx";
import { ResultBar, Toolbar } from "./components/Toolbar.jsx";
import { Gallery, RequestList } from "./components/ResultsList.jsx";
import { RequestDetail } from "./components/RequestDetail.jsx";
import { Verdict } from "./components/Verdict.jsx";
import { CookieList } from "./components/CookieList.jsx";
import { MiniFace, Window } from "./components/Window.jsx";
import { Logo } from "./components/Logo.jsx";
import { InfoPage, PAGES } from "./components/InfoPages.jsx";
import { NotFound } from "./components/NotFound.jsx";
import { DetailPanel } from "./components/DetailPanel.jsx";
import { AccountMenu, SignInDialog } from "./components/AccountMenu.jsx";
import { MobileScan } from "./components/MobileScan.jsx";
import { useMediaQuery } from "./hooks/useMediaQuery.js";
import * as Dialog from "@radix-ui/react-dialog";
import { ACCOUNT_PAGES, AccountShell } from "./components/AccountPages.jsx";
import { ShareDialog } from "./components/ShareDialog.jsx";
import { SharedView } from "./components/SharedView.jsx";
import { SettingsPage } from "./components/settings/SettingsPage.jsx";
import { SAMPLE_SCAN, Tour, Welcome, useNarrator } from "./tour/index.js";
import {
  ANON_DAYS,
  DEFAULT_FILTERS,
  countEntries,
  filterEntries,
  clearHistory,
  downloadJson,
  dropLocal,
  hostOf,
  loadHistory,
  loadLocal,
  loadUi,
  makeThumb,
  migrateLegacyLocal,
  normalizeUrl,
  scanDelta,
  summarizeScan,
  partitionOf,
  previewKind,
  pushHistory,
  safeHref,
  saveLocal,
  saveUi,
} from "./lib.js";
import { Button } from "glisse";


const TAB_KEYS = new Set(["verdict", "requests", "media", "cookies"]);
const DAY = 24 * 60 * 60 * 1000;
const PATH = window.location.pathname;

// The old account page lives in settings now.
if (PATH === "/account") window.location.replace(`/settings/security${window.location.search}`);

export default function App() {
  const { me, reload } = useMe();
  // Motion and density follow the person's settings (motion "system" = the OS).
  const { reduceMotion = "system", density = "comfortable" } = me?.user?.prefs ?? {};
  useEffect(() => {
    document.documentElement.dataset.motion = reduceMotion;
    document.documentElement.dataset.density = density;
  }, [reduceMotion, density]);
  if (PATH === "/s") return <Shell me={me} shared>{() => <SharedView />}</Shell>;
  if (PATH === "/settings" || PATH.startsWith("/settings/")) {
    return <Shell me={me}>{() => <SettingsPage me={me} tab={PATH.split("/")[2]} reload={reload} />}</Shell>;
  }
  if (ACCOUNT_PAGES[PATH]) return <Shell me={me}>{() => <AccountShell path={PATH} me={me} />}</Shell>;
  if (PATH !== "/" && !PAGES[PATH]) return <Shell me={me}>{() => <NotFound />}</Shell>;
  return <Scanner me={me} reload={reload} />;
}

const LEGAL = [
  ["About", "/about"],
  ["Privacy", "/privacy"],
  ["Acceptable use", "/acceptable-use"],
];

// Header and page frame shared by every view. The logo is far left; the address field and Scan sit
// just before the account menu at the right (on phones a bottom Scan button opens the field as a
// sheet).
// About, Privacy and the terms live in the footer.
function Shell({ me, busy = false, form, children }) {
  const phone = useMediaQuery("(max-width: 639px)");
  return (
    <div className="min-h-dvh flex flex-col text-ink font-body">
      <header className="relative z-30 shrink-0 h-16 flex items-center gap-3 sm:gap-6 px-4 sm:px-6 border-b border-border bg-desk/80 backdrop-blur">
        <a href="/" onClick={() => saveUi(null)} className="flex items-center gap-2 shrink-0 max-sm:-ml-1.5 max-sm:size-11 max-sm:justify-center" aria-label="Sluicify home">
          <Logo busy={busy} className="size-8" />
          <span className="font-display text-xl font-semibold tracking-tight hidden sm:inline">sluicify</span>
        </a>
        {form && !phone && (
          <div data-tour="url-form" className="ml-auto min-w-0 max-w-xl flex-1">
            {form}
          </div>
        )}
        <div className={`shrink-0 ${form && !phone ? "" : "ml-auto"}`}>
          <AccountMenu me={me} />
        </div>
      </header>
      <main className="relative flex-1 flex flex-col overflow-x-clip">{children()}</main>
      <footer className={`shrink-0 border-t border-border px-4 sm:px-6 py-2 text-xs text-muted flex flex-wrap items-center gap-x-5 ${form ? "pb-[calc(env(safe-area-inset-bottom,0px)+6rem)] sm:pb-2" : ""}`}>
        {LEGAL.map(([label, href]) => (
          <a key={href} href={href} className="inline-flex min-h-11 items-center px-2 hover:text-ink fine:min-h-8">
            {label}
          </a>
        ))}
      </footer>
      {form && <MobileScan busy={busy}>{form}</MobileScan>}
    </div>
  );
}

function Scanner({ me, reload }) {
  const { status, data, error, action, run, cancel, restore, fail } = useScan();
  const lastScan = useRef(null); // what "Try again" repeats, rescan flag included
  const [signInOpen, setSignInOpen] = useState(false);
  // What a rescan changed: the summary taken just before it, and the one-line result for that scan.
  const before = useRef(null);
  const [delta, setDelta] = useState(null);
  useEffect(() => {
    if (status !== "success" || !data || !before.current) return;
    setDelta({ at: data.scannedAt, text: scanDelta(before.current, summarizeScan(data)) });
    before.current = null;
  }, [status, data]);
  const user = me?.user ?? null;
  const partition = partitionOf(user);
  // Response capture: the server announces it in /api/config only when it exists (never in a normal deployment), with its
  // mode (synthetic fixtures, or real sites). The opt-in starts unticked on every visit and is never remembered.
  const responseCapture = useSiteConfig().responseCapture ?? null;
  const [keepResponses, setKeepResponses] = useState(false);
  const [input, setInput] = useState("");
  const [target, setTarget] = useState("");
  const [history, setHistory] = useState(loadHistory);
  const [recent, setRecent] = useState(null); // the account's latest scans, from the server
  const prefs = me?.user?.prefs ?? {};
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [activeId, setActiveId] = useState(null);
  const [tab, setTab] = useState("verdict");
  const [sharing, setSharing] = useState(false);
  const narrator = useNarrator(me?.user?.prefs);
  // The welcome: on a first sign-in, or replayed from Settings (?welcome=1).
  const [welcoming, setWelcoming] = useState(false);
  // The guided tour runs over a bundled sample scan (?tour=1, or from the welcome).
  const [touring, setTouring] = useState(false);
  // "scan" | "saved" | "local" | "offline": where the shown result came from.
  const [source, setSource] = useState("scan");
  // /about, /privacy, /acceptable-use show a page instead of the scanner.
  const [infoPath, setInfoPath] = useState(() => (PAGES[PATH] ? PATH : null));
  // ?scan= and ?url= are looked up first; show nothing until we know.
  const [booting, setBooting] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return !infoPath && (q.has("url") || q.has("scan"));
  });

  const desktop = useMediaQuery("(min-width: 1024px)");
  // The phone dialog has no trigger, so remember the row that opened it and hand focus back on close.
  const returnFocusRef = useRef(null);
  const sheetRef = useRef(null);
  function selectRequest(id) {
    if (activeId == null) returnFocusRef.current = document.activeElement;
    setActiveId(id);
  }
  const urlRef = useRef(null);
  const searchRef = useRef(null);

  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));

  // Point the page at a result with a fresh view; a scan or a stored copy follows.
  function select(url, scanId) {
    setInput(url);
    setTarget(url);
    setFilters((f) => ({ ...DEFAULT_FILTERS, view: prefs.requestsView ?? f.view }));
    setActiveId(null);
    setTab(prefs.defaultTab ?? "verdict");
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
    // Only a ticked opt-in, a signed-in visitor and an address the announced mode allows ask to keep responses; the server decides again.
    const keep = keepResponses && Boolean(user) && offersCapture(responseCapture, url);
    const opts = keep ? { ...options, captureBodies: true } : options;
    before.current = opts?.rescan && data && !data.sample ? summarizeScan(data) : null;
    lastScan.current = { url, options: opts };
    select(url);
    setSource("scan");
    run(url, opts);
  }
  const offerOptIn = Boolean(user && offersCapture(responseCapture, normalizeUrl(input)));
  const optIn = offerOptIn ? <CaptureOptIn checked={keepResponses} onChange={setKeepResponses} limits={responseCapture.limits} mode={responseCapture.mode} /> : null;
  const optInCompact = offerOptIn ? (
    <CaptureOptIn compact checked={keepResponses} onChange={setKeepResponses} limits={responseCapture.limits} mode={responseCapture.mode} />
  ) : null;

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
      fail(err.status === 401 ? "Sign in to open your saved scans." : err.message, errorAction(err));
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
    if (q.has("tour")) return startTour();
    if (q.has("sample")) return showSample(); // the sample report on its own, for review
    if (user && (q.has("welcome") || user.onboarding?.needed)) return setWelcoming(true);
    urlRef.current?.focus();
    // eslint-disable-next-line react/exhaustive-deps
  }, [me]);

  // The tour: show the sample, then let each step bring its part into view.
  function showSample() {
    setWelcoming(false);
    setInput(SAMPLE_SCAN.url);
    setTarget(SAMPLE_SCAN.url);
    setFilters(DEFAULT_FILTERS);
    setActiveId(null);
    setTab("verdict");
    setSource("sample");
    restore({ ...SAMPLE_SCAN });
  }
  function startTour() {
    showSample();
    setTouring(true);
  }
  const STEP_TABS = { requests: "requests", detail: "requests", media: "media", cookies: "cookies" };
  async function onTourStep(step) {
    setTab(STEP_TABS[step.id] ?? "verdict");
    setActiveId(step.id === "detail" ? 0 : null);
    if (step.id === "detail" || step.id === "requests") window.scrollTo({ top: 0 });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  // The tour ends where it stands: the sample stays open so nothing is lost.
  function endTour() {
    setTouring(false);
    setTab("verdict");
    setActiveId(null);
    window.scrollTo({ top: 0 });
    if (window.location.search) window.history.replaceState(null, "", "/");
  }

  // The account's recent scans for the start page.
  useEffect(() => {
    if (!user || status !== "idle") return;
    api.scans().then(setRecent, () => setRecent(null)); // on failure show nothing rather than a false "no saved scans"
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
      items.map((e) => ({ ...e, id: id++, group, thirdParty: Boolean(e.thirdParty), sample: Boolean(data.sample) })),
    );
  }, [data]);

  const counts = useMemo(() => countEntries(entries), [entries]);

  const media = useMemo(() => entries.filter((e) => previewKind(e)), [entries]);

  const visible = useMemo(() => filterEntries(entries, filters), [entries, filters]);

  const listed = tab === "media" ? media : visible;
  const active = entries.find((e) => e.id === activeId) ?? null;

  // Keyboard shortcuts (the ? help lives in Toolbar).
  useEffect(() => {
    function onKey(e) {
      if (prefs.shortcuts === false && e.key !== "Escape") return; // turned off in settings
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      // Dialogs and menus own their keys (Esc, arrows, letters).
      if (e.target.closest?.('[role="dialog"],[role="menu"],[role="listbox"]')) return;
      // The response reader owns its keys too (/ opens its search, Esc closes that, arrows move the caret).
      if (e.target.closest?.(".cm-editor")) return;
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
        // Arrows only drive the list when focus is in it (or nowhere); otherwise the page scrolls as usual.
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !(e.target === document.body || e.target.closest?.('[aria-label="Requests"],[aria-label="Media"],[data-tour="detail-panel"]'))) return;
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
    <Shell
      me={me}
      busy={status === "loading"}
      form={!idle && !infoPath ? <UrlForm ref={urlRef} value={input} onChange={setInput} onSubmit={scan} loading={status === "loading"} /> : null}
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
            optIn={optIn}
            onSample={showSample}
            signedIn={Boolean(user)}
            onOpen={(key) => (user ? openSaved(key) : openLocal(key))}
            saved={user ? recent : null}
            device={history}
            onClearDevice={() => setHistory(clearHistory())}
          />
        )}

        {!infoPath && status === "loading" && (
          <div className="flex-1 grid place-items-center p-6">
            <ScanTerminal url={host} onCancel={cancel} />
          </div>
        )}

        {!infoPath && status === "error" && (
          <div className="flex-1 grid place-items-center p-6">
            <section className="win flex w-full max-w-md flex-col items-center gap-4 p-6 text-center">
              <MiniFace className="size-6 text-accent" />
              <p role="alert" className="text-[15px] text-ink">
                {error}
              </p>
              {action === "retry" && target && (
                <Button type="button" onClick={() => scan(lastScan.current?.url ?? target, lastScan.current?.options)}>
                  Try again
                </Button>
              )}
              {action === "limit" && (
                <div className="flex flex-wrap justify-center gap-3">
                  {!user && me?.signIn?.available?.length > 0 && (
                    <Button type="button" variant="filled" onClick={() => setSignInOpen(true)}>
                      Sign in for more
                    </Button>
                  )}
                  <Button type="button" onClick={showSample}>
                    See a sample report
                  </Button>
                </div>
              )}
              {action === "edit" && (
                <Button type="button" onClick={() => urlRef.current?.select()}>
                  Change address
                </Button>
              )}
            </section>
          </div>
        )}

        <SignInDialog available={me?.signIn?.available ?? []} signIn={me?.signIn} open={signInOpen} onOpenChange={setSignInOpen} />

        {welcoming && (
          <Welcome
            me={me}
            narrator={narrator}
            reload={reload}
            onDone={(choice) => {
              setWelcoming(false);
              if (choice === "tour") startTour();
            }}
          />
        )}

        {!infoPath && status === "success" && data && (
          <>
            <ResultBar
              data={data}
              delta={delta?.at === data.scannedAt ? delta.text : null}
              host={host}
              tab={tab}
              setTab={(t) => {
                setTab(t);
                setActiveId(null);
              }}
              tabCounts={tabCounts}
              source={source}
              signedIn={Boolean(user)}
              sample={Boolean(data.sample)}
              onRescan={data.sample ? () => {} : () => scan(data.url ?? target, { rescan: true })}
              onShare={data.sample ? (touring ? () => {} : null) : user && data.saved && source !== "offline" ? () => setSharing(true) : null}
              onExport={() =>
                downloadJson(
                  { url: data.url, scannedAt: data.scannedAt, total: data.total, report: data.report, cookies: data.cookies, requests: entries },
                  `sluicify-${host}-${data.scannedAt.slice(0, 10)}.json`,
                )
              }
            />

            {optInCompact && <div className="mx-auto mb-1 w-full max-w-[1200px] px-4 sm:px-6">{optInCompact}</div>}
            {data.responses && tab !== "requests" && <CaptureNotice summary={data.responses} mode={responseCapture?.mode} />}
            {tab === "verdict" && <Verdict data={data} entries={entries} host={host} onRequests={showRequests} onTab={setTab} />}

            {tab === "cookies" && (
              <div className="flex-1 px-4 py-6 sm:px-6 sm:py-12">
                {data.cookies?.length ? (
                  <Window
                    title={(() => {
                      const other = data.cookies.filter((c) => c.thirdParty).length;
                      return other ? `${other} of ${data.cookies.length} from other sites` : `All ${data.cookies.length} from this site`;
                    })()}
                    className="mx-auto max-w-[960px]"
                  >
                    <CookieList cookies={data.cookies} scannedAt={data.scannedAt} />
                  </Window>
                ) : (
                  <div className="win mx-auto flex max-w-md flex-col items-center gap-4 p-6 text-center">
                    <MiniFace className="size-6 text-accent" />
                    <p className="text-[15px] text-ink">This page set no cookies.</p>
                  </div>
                )}
              </div>
            )}

            {(tab === "requests" || tab === "media") && (
              <>
                {tab === "requests" && data.responses && <CaptureNotice summary={data.responses} mode={responseCapture?.mode} />}
                {tab === "requests" && (
                  <Toolbar counts={counts} filters={filters} setFilter={setFilter} searchRef={searchRef} />
                )}
                <div className="flex-1 flex lg:items-start">
                  <section className="flex-1 min-w-0" aria-label={tab === "media" ? "Media" : "Requests"}>
                    {listed.length === 0 ? (
                      <div className="p-10 text-center text-sm text-muted space-y-3">
                        <div>{tab === "media" ? "Nothing to preview." : "Nothing matches."}</div>
                        {tab === "requests" && (
                          <Button
                            type="button"
                            onClick={() => setFilters((f) => ({ ...DEFAULT_FILTERS, view: f.view }))}
                          >
                            Clear filters
                          </Button>
                        )}
                      </div>
                    ) : tab === "media" || filters.view === "grid" ? (
                      <Gallery entries={listed} activeId={activeId} onSelect={selectRequest} />
                    ) : (
                      <RequestList entries={listed} activeId={activeId} onSelect={selectRequest} groupSegments={filters.groupSegments ?? true} group={filters.group} />
                    )}
                  </section>

                  {active && desktop && (
                    <DetailPanel>
                      <RequestDetail entry={active} onClose={() => setActiveId(null)} scanId={data.sample ? null : data.id} responseCapture={responseCapture} />
                    </DetailPanel>
                  )}
                  {/* Below lg the details open as a bottom sheet (a real dialog): focus moves in, is trapped, and returns to the row. */}
                  {active && !desktop && (
                    <Dialog.Root open modal={!touring} onOpenChange={(o) => !o && setActiveId(null)}>
                      <Dialog.Portal>
                        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60" />
                        <Dialog.Content
                          ref={sheetRef}
                          aria-labelledby="request-detail-title"
                          aria-describedby={undefined}
                          data-tour="detail-panel"
                          onCloseAutoFocus={(e) => {
                            e.preventDefault();
                            returnFocusRef.current?.focus?.();
                          }}
                          className={`float-layer fixed inset-x-0 z-50 flex flex-col border border-border bg-surface focus:outline-none
                            ${touring ? "top-0 max-h-[52dvh] rounded-b-xl" : "bottom-0 max-h-[88dvh] rounded-t-xl border-b-0"}`}
                        >
                          {/* Drag handle: pull down 90px or more to close (Esc and the close button work too). */}
                          <div
                            aria-hidden="true"
                            onPointerDown={(e) => {
                              const start = e.clientY;
                              const el = sheetRef.current;
                              e.currentTarget.setPointerCapture(e.pointerId);
                              const move = (ev) => {
                                if (el) el.style.transform = `translateY(${Math.max(0, ev.clientY - start)}px)`;
                              };
                              const up = (ev) => {
                                e.currentTarget.removeEventListener("pointermove", move);
                                e.currentTarget.removeEventListener("pointerup", up);
                                e.currentTarget.removeEventListener("pointercancel", up);
                                if (el) el.style.transform = "";
                                if (ev.type === "pointerup" && ev.clientY - start > 90) setActiveId(null);
                              };
                              e.currentTarget.addEventListener("pointermove", move);
                              e.currentTarget.addEventListener("pointerup", up);
                              e.currentTarget.addEventListener("pointercancel", up);
                            }}
                            className={`${touring ? "hidden" : "flex"} h-6 shrink-0 cursor-grab touch-none items-center justify-center`}
                          >
                            <span className="h-1 w-9 rounded-sm bg-strong" />
                          </div>
                          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-1">
                            <RequestDetail entry={active} onClose={() => setActiveId(null)} titleId="request-detail-title" scanId={data.sample ? null : data.id} responseCapture={responseCapture} />
                          </div>
                        </Dialog.Content>
                      </Dialog.Portal>
                    </Dialog.Root>
                  )}
                </div>
              </>
            )}
            {sharing && <ShareDialog scan={data} me={me} open={sharing} onOpenChange={setSharing} />}
            {touring && (
              <Tour
                narrator={narrator}
                startAt={user?.onboarding?.tour?.finished ? undefined : user?.onboarding?.tour?.chapter}
                onStep={onTourStep}
                onClose={endTour}
                reduceMotion={user?.prefs?.reduceMotion}
              />
            )}
          </>
        )}
        </>
      )}
    </Shell>
  );
}
