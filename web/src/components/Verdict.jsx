import { useId, useMemo, useState } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import { PageShot } from "./PageShot.jsx";
import { MiniFace } from "./Window.jsx";
import { formatBytes, hostOf, isProblem, plural, timeAgo } from "../lib.js";

// The scan report: verdict first, then four summary tiles, then the company
// evidence, then the raw requests. Everything it says is counted from the
// requests the page actually made; nothing is inferred about what was sent.

const ring = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-coral";
const press = "transition-[background-color,border-color,transform] duration-[120ms] active:scale-[.98] motion-reduce:active:scale-100";

// One row per company, however many categories it falls under, so the
// headline count is unique companies. Ranked by requests, then name.
function buildCompanies(entries) {
  const byName = new Map();
  for (const e of entries) {
    if (!e.tracker) continue;
    const c = byName.get(e.tracker) ?? { name: e.tracker, categories: new Set(), requests: [], domains: new Map(), cloaked: new Set() };
    if (e.trackerCategory) c.categories.add(e.trackerCategory);
    c.requests.push(e);
    const host = hostOf(e.url) || "unknown host";
    c.domains.set(host, (c.domains.get(host) ?? 0) + 1);
    if (e.trackerCloaked) c.cloaked.add(host);
    byName.set(e.tracker, c);
  }
  return [...byName.values()]
    .map((c) => ({ ...c, categories: [...c.categories].toSorted(), domains: [...c.domains].toSorted((a, b) => b[1] - a[1]) }))
    .toSorted((a, b) => b.requests.length - a.requests.length || a.name.localeCompare(b.name));
}

// Other sites the page talked to that aren't on the tracker list: shown
// separately, because "unrecognised" isn't the same as "harmless".
function buildUnclassified(entries) {
  const byHost = new Map();
  for (const e of entries) {
    if (e.tracker || !e.thirdParty || !/^https?:/i.test(e.url)) continue;
    const host = hostOf(e.url);
    if (host) byHost.set(host, (byHost.get(host) ?? 0) + 1);
  }
  return [...byHost].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const GRADE_TONE = {
  A: "text-emerald-300 border-emerald-300/40",
  B: "text-emerald-300 border-emerald-300/40",
  C: "text-amber-200 border-amber-200/40",
  D: "text-coral border-coral/50",
  F: "text-coral border-coral/50",
};

function Grade({ report }) {
  const id = useId();
  return (
    <details data-tour="grade-sticker" className="group shrink-0 rounded-xl border border-edge bg-surface">
      <summary className={`flex cursor-pointer list-none items-center gap-3 rounded-xl p-3 ${ring}`}>
        <span className={`grid size-12 place-items-center rounded-lg border-2 font-display text-2xl font-bold ${GRADE_TONE[report.grade] ?? GRADE_TONE.C}`}>
          {report.grade}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-medium text-zinc-100">
            {report.label} · {report.score}/100
          </span>
          <span className="flex items-center gap-1 text-xs text-zinc-400">
            how it&apos;s graded <ChevronDown size={12} aria-hidden className="transition-transform group-open:rotate-180" />
          </span>
        </span>
      </summary>
      <ul aria-labelledby={id} className="border-t border-edge px-4 py-3 text-sm space-y-2 min-w-64">
        <li id={id} className="sr-only">
          Points lost from 100
        </li>
        {(report.breakdown ?? []).map((b) => (
          <li key={b.key} className="flex items-baseline justify-between gap-4">
            <span className="text-zinc-300" title={b.rule}>
              {b.label}
            </span>
            <span className={`font-mono tabular-nums ${b.points < 0 ? "text-coral" : "text-zinc-500"}`}>{b.points || 0}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Tile({ value, unit, label, detail, onClick, unavailable }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={`flex h-full w-full flex-col items-start justify-start rounded-xl border border-edge bg-surface p-4 text-left hover:border-zinc-600 ${press} ${ring}`}
      >
        <span className="block font-display text-3xl font-semibold tracking-tight text-zinc-100 tabular-nums">
          {unavailable ? <span className="text-xl text-zinc-500">unavailable</span> : value}
          {!unavailable && unit && <span className="ml-1 text-base font-normal text-zinc-400">{unit}</span>}
        </span>
        <span className="mt-1 block text-sm text-zinc-300">{label}</span>
        {detail && <span className="mt-0.5 block text-xs text-zinc-500">{detail}</span>}
        <span className="mt-auto inline-flex items-center gap-1 pt-3 text-xs text-zinc-400">
          see evidence <ArrowRight size={12} aria-hidden />
        </span>
      </button>
    </li>
  );
}

function CompanyRow({ company, rank, top, onRequests }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const n = company.requests.length;
  return (
    <li className="border-t border-edge first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
        className={`grid w-full grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 text-left hover:bg-white/[0.03] sm:grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,14rem)_9rem_1rem] ${ring}`}
      >
        <span className="font-mono text-xs text-zinc-500 tabular-nums">{rank}</span>
        <span className="min-w-0 truncate font-medium text-zinc-100">{company.name}</span>
        <span className="col-start-2 row-start-2 flex flex-wrap gap-1.5 sm:col-start-auto sm:row-start-auto">
          {company.categories.length ? (
            company.categories.map((c) => (
              <span key={c} className="rounded-md border border-edge px-1.5 py-0.5 text-[11px] text-zinc-300">
                {c}
              </span>
            ))
          ) : (
            <span className="text-[11px] text-zinc-500">no category listed</span>
          )}
        </span>
        <span className="col-start-3 row-start-1 flex items-center justify-end gap-2 sm:col-start-auto sm:row-start-auto">
          <span aria-hidden className="hidden h-1.5 rounded-sm bg-coral/80 sm:block" style={{ width: `${Math.max(6, (n / top) * 72)}px` }} />
          <span className="font-mono text-sm text-zinc-100 tabular-nums">
            {n} <span className="text-zinc-500">{n === 1 ? "req" : "reqs"}</span>
          </span>
        </span>
        <ChevronDown size={16} aria-hidden className={`hidden text-zinc-500 transition-transform sm:block ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div id={panel} className="grid gap-4 px-4 pb-4 sm:pl-[3.25rem] sm:grid-cols-2">
          <div>
            <h4 className="text-xs font-medium text-zinc-400">Domains contacted</h4>
            <ul className="mt-1.5 space-y-1 font-mono text-xs">
              {company.domains.map(([host, count]) => (
                <li key={host} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate text-zinc-200">
                    {host}
                    {company.cloaked.has(host) && <span className="ml-2 font-body text-[11px] text-coral">disguised as the site</span>}
                  </span>
                  <span className="text-zinc-500 tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-medium text-zinc-400">Requests</h4>
            <ul className="mt-1.5 space-y-1 font-mono text-xs">
              {company.requests.slice(0, 5).map((e) => (
                <li key={e.id} className="flex gap-2">
                  <span className={e.status && e.status < 400 ? "text-zinc-400" : "text-coral"}>{e.status ?? "failed"}</span>
                  <span className="truncate text-zinc-300">{shortUrl(e.url)}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => onRequests({ group: "tracker", query: company.name })}
              className={`mt-2 inline-flex items-center gap-1 rounded-md text-xs text-coral hover:underline ${ring}`}
            >
              {n > 5 ? `all ${n} requests` : "open in requests"} <ArrowRight size={12} aria-hidden />
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

const goCompanies = () => document.getElementById("companies")?.scrollIntoView({ behavior: "smooth", block: "start" });

function shortUrl(url) {
  try {
    const u = new URL(url);
    return u.host + u.pathname;
  } catch {
    return url;
  }
}

function Section({ id, title, sub, children, ...rest }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-28" {...rest}>
      <h2 id={`${id}-title`} className="font-display text-xl font-semibold tracking-tight text-zinc-100">
        {title}
      </h2>
      {sub && <p className="mt-1 text-sm text-zinc-400">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// title/tag: a shared copy gets an eyebrow and a passed-along tag.
export function Verdict({ data, entries, host, onRequests, onTab, title, tag }) {
  const report = data.report;
  const companies = useMemo(() => buildCompanies(entries), [entries]);
  const unclassified = useMemo(() => buildUnclassified(entries), [entries]);
  const [showAllCompanies, setShowAllCompanies] = useState(false);

  const total = data.total ?? entries.length;
  const otherSiteRequests = entries.filter((e) => e.thirdParty).length;
  const problems = entries.filter(isProblem).length;
  const sized = entries.filter((e) => e.size != null).length;
  const bytes = entries.reduce((sum, e) => sum + (e.size ?? 0), 0);
  const cookieTotal = Array.isArray(data.cookies) ? data.cookies.length : data.cookies?.total;
  const otherCookies = Array.isArray(data.cookies) ? data.cookies.filter((c) => c.thirdParty).length : data.cookies?.thirdParty;
  const consentTool = report?.consent?.tool;
  const finalHost = hostOf(data.finalUrl ?? "");
  const scannedAt = data.scannedAt;
  const media = entries.filter((e) => e.group === "media").length;

  const n = companies.length;
  const shown = showAllCompanies ? companies : companies.slice(0, 12);
  const top = companies[0]?.requests.length ?? 1;

  return (
    // Quiet, solid charcoal: no dotted desk behind the report.
    <div className="flex-1 bg-charcoal">
      <div className="mx-auto w-full max-w-5xl space-y-12 px-4 py-8 sm:px-8 sm:py-10">
        {/* 1. The verdict */}
        <section aria-labelledby="verdict-title">
          {tag}
          {title && <p className="mt-3 text-xs text-zinc-500">{title}</p>}
          {data.trimmed && (
            <p role="note" className="mb-4 rounded-lg border border-amber-200/30 bg-amber-200/5 px-3 py-2 text-sm text-amber-100">
              Partial scan: the page was very large, so some requests were left out of this copy.
            </p>
          )}
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h1 id="verdict-title" className="font-display text-3xl font-bold tracking-tight text-zinc-100 sm:text-[40px] sm:leading-[1.1]">
                {total === 0 ? (
                  "No requests recorded"
                ) : n > 0 ? (
                  <>
                    <span className="text-coral">{n}</span> {n === 1 ? "company" : "companies"} detected
                  </>
                ) : (
                  "No known trackers detected"
                )}
              </h1>
              <p className="mt-3 max-w-2xl text-zinc-300">
                {total === 0
                  ? "The page loaded nothing we could record. It may have blocked our browser or failed to load."
                  : `From ${plural(total, "request")}, ${otherSiteRequests ? `${otherSiteRequests} of them to other sites` : "all to the site itself"}${
                      unclassified.length ? `, including ${plural(unclassified.length, "domain")} not on the tracker list` : ""
                    }.`}
              </p>
              {total > 0 && (
                <p className="mt-2 max-w-2xl text-sm text-zinc-400">
                  A request shows a connection was made, not what data was sent.
                  {consentTool ? ` These loaded before the ${consentTool} banner was answered.` : n > 0 ? " These loaded before any consent was given." : ""}
                </p>
              )}
            </div>
            {report && <Grade report={report} />}
          </div>
        </section>

        {/* 2. Summary tiles */}
        {total > 0 && (
          <ul data-tour="facts" aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile
              value={n}
              label={n === 1 ? "company detected" : "companies detected"}
              detail={
                unclassified.length
                  ? `+${unclassified.length} unclassified ${unclassified.length === 1 ? "domain" : "domains"}`
                  : otherSiteRequests
                    ? "all recognised"
                    : "no other sites contacted"
              }
              onClick={goCompanies}
            />
            <Tile value={total} label={total === 1 ? "request" : "requests"} detail={otherSiteRequests ? `${otherSiteRequests} to other sites` : "none to other sites"} onClick={() => onRequests({})} />
            <Tile
              value={cookieTotal}
              unavailable={cookieTotal == null}
              label={cookieTotal === 1 ? "cookie" : "cookies"}
              detail={otherCookies != null ? `${otherCookies} from other sites` : null}
              onClick={() => onTab("cookies")}
            />
            <Tile
              value={formatBytes(bytes).split(" ")[0]}
              unit={formatBytes(bytes).split(" ")[1]}
              unavailable={sized === 0}
              label="transferred"
              detail={sized === 0 ? "no sizes reported" : sized < total ? `size known for ${sized} of ${total}` : "all sizes known"}
              onClick={() => onRequests({ sort: "size" })}
            />
          </ul>
        )}

        {/* Page capture: small, collapsible, just to recognise the page. */}
        {total > 0 && (
          <details className="group rounded-xl border border-edge bg-surface">
            <summary className={`flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 ${ring}`}>
              {data.screenshot && <img src={data.screenshot} alt="" className="h-9 w-16 rounded-md border border-edge object-cover object-top" />}
              <span className="min-w-0 flex-1 text-sm text-zinc-300">
                Page capture
                <span className="text-zinc-500">
                  {" "}
                  · {scannedAt ? `captured ${timeAgo(scannedAt)}` : "capture time unknown"}
                  {finalHost && finalHost !== host ? ` · ended on ${finalHost}` : ""}
                </span>
              </span>
              <ChevronDown size={16} aria-hidden className="text-zinc-500 transition-transform group-open:rotate-180" />
            </summary>
            <div className="border-t border-edge p-4">
              {data.screenshot ? (
                <PageShot src={data.screenshot} host={host}>
                  <img
                    src={data.screenshot}
                    alt={`Screenshot of ${host} when it was scanned`}
                    className="block max-h-[420px] w-full rounded-md object-cover object-top"
                  />
                </PageShot>
              ) : (
                <p className="text-sm text-zinc-500">No capture was saved for this scan.</p>
              )}
            </div>
          </details>
        )}

        {/* 3. Company evidence */}
        {total > 0 && (
          <Section
            id="companies"
            title="Companies detected"
            sub={n ? "Ranked by requests. Some companies fit more than one category." : "None of the domains matched the tracker list."}
            data-tour="companies"
          >
            {n > 0 && (
              <div className="overflow-hidden rounded-xl border border-edge bg-surface">
                <div className="hidden grid-cols-[1.5rem_minmax(0,1fr)_minmax(0,14rem)_9rem_1rem] gap-x-3 border-b border-edge px-4 py-2 text-xs text-zinc-500 sm:grid" aria-hidden>
                  <span>#</span>
                  <span>company</span>
                  <span>category</span>
                  <span className="text-right">requests</span>
                  <span />
                </div>
                <ul>
                  {shown.map((c, i) => (
                    <CompanyRow key={c.name} company={c} rank={i + 1} top={top} onRequests={onRequests} />
                  ))}
                </ul>
                {n > 12 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCompanies((v) => !v)}
                    className={`w-full border-t border-edge px-4 py-2.5 text-sm text-zinc-300 hover:bg-white/[0.03] ${ring}`}
                  >
                    {showAllCompanies ? "show fewer" : `show all ${n}`}
                  </button>
                )}
              </div>
            )}

            {unclassified.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-medium text-zinc-200">Unclassified domains</h3>
                <p className="mt-0.5 text-xs text-zinc-500">Other sites contacted that aren&apos;t on the tracker list.</p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {unclassified.slice(0, 24).map(([d, count]) => (
                    <li key={d}>
                      <button
                        type="button"
                        onClick={() => onRequests({ domain: d })}
                        className={`inline-flex items-center gap-2 rounded-md border border-edge bg-surface px-2.5 py-1.5 font-mono text-xs text-zinc-300 hover:border-zinc-600 ${press} ${ring}`}
                      >
                        {d} <span className="text-zinc-500 tabular-nums">{count}</span>
                      </button>
                    </li>
                  ))}
                  {unclassified.length > 24 && (
                    <li>
                      <button type="button" onClick={() => onRequests({ thirdOnly: true })} className={`rounded-md px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 ${ring}`}>
                        +{unclassified.length - 24} more
                      </button>
                    </li>
                  )}
                </ul>
              </div>
            )}
          </Section>
        )}

        {/* 4. Deeper technical detail */}
        {total > 0 && (
          <Section id="network" title="Network requests" sub={`${plural(total, "request")}${problems ? `, ${problems} failed or blocked` : ""}.`}>
            <div className="flex flex-wrap gap-2">
              {[
                [`all ${total}`, {}],
                ["other sites only", { thirdOnly: true }],
                ["largest first", { sort: "size" }],
                ...(problems ? [[`failed (${problems})`, { problemsOnly: true }]] : []),
                ...(media ? [[`media (${media})`, { group: "media" }]] : []),
              ].map(([label, patch]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => onRequests(patch)}
                  className={`h-9 rounded-lg border border-edge bg-surface px-3 text-sm text-zinc-200 hover:border-zinc-600 ${press} ${ring}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <ul className="mt-3 overflow-hidden rounded-xl border border-edge bg-surface font-mono text-[12.5px]">
              {[...entries.filter((e) => e.tracker), ...entries.filter((e) => !e.tracker)].slice(0, 6).map((e) => (
                <li key={e.id} className="flex gap-3 border-t border-edge px-4 py-2 first:border-t-0">
                  <span className={`w-10 shrink-0 ${e.status && e.status < 400 ? "text-zinc-400" : "text-coral"}`}>{e.status ?? "—"}</span>
                  <span className="min-w-0 flex-1 truncate text-zinc-300">{shortUrl(e.url)}</span>
                  {e.tracker && <span className="hidden shrink-0 text-zinc-400 sm:inline">{e.tracker}</span>}
                </li>
              ))}
            </ul>
          </Section>
        )}

        <p className="flex items-center gap-2 text-xs text-zinc-500">
          <MiniFace className="size-4 text-cyan-200" /> scanned by Curious
        </p>
      </div>
    </div>
  );
}
