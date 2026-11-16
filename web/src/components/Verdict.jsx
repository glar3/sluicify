import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowRight, ChevronDown, TriangleAlert } from "lucide-react";
import { GradeSticker } from "./GradeSticker.jsx";
import { PageShot } from "./PageShot.jsx";
import { MiniFace } from "./Window.jsx";
import { formatBytes, hostOf, isProblem, plural, timeAgo } from "../lib.js";

// The scan report: verdict first, then summary stats, then the company
// evidence, then the raw requests. Everything it says is counted from the
// requests the page actually made; nothing is inferred about what was sent.

const ring = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const press = "transition-colors duration-150 ease-sluice";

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

const isBad = (status) => !status || status >= 400;

function Status({ status }) {
  return (
    <span className={isBad(status) ? "text-danger" : "text-muted"}>
      {isBad(status) && <span aria-hidden>{"✕ "}</span>}
      {status ?? "failed"}
    </span>
  );
}

// The score and the scoring rules, beside the one grade mark (no second grade object).
function Grade({ report }) {
  const id = useId();
  return (
    <details className="group mt-4 max-w-sm rounded-xl border border-border bg-surface">
      <summary className={`flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-3 py-2.5 ${ring}`}>
        <span className="text-sm font-medium text-ink">
          {report.label} · <span className="font-mono tabular-nums">{report.score}/100</span>
        </span>
        <span className="flex items-center gap-1 text-xs text-muted">
          How it&apos;s graded <ChevronDown size={12} aria-hidden className="transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        </span>
      </summary>
      <ul aria-labelledby={id} className="space-y-2 border-t border-border px-4 py-3 text-sm">
        <li id={id} className="sr-only">
          Points lost from 100
        </li>
        {(report.breakdown ?? []).map((b) => (
          <li key={b.key} className="flex items-baseline justify-between gap-4">
            <span className="text-muted" title={b.rule}>
              {b.label}
            </span>
            <span className={`font-mono tabular-nums ${b.points < 0 ? "text-danger" : "text-faint"}`}>{b.points || 0}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

// Summary panel: compact tabular numeral, mono caption, real values only.
function Stat({ value, label, detail, onClick, unavailable }) {
  return (
    <li>
      <button type="button" onClick={onClick} className={`flex h-full w-full flex-col items-start rounded-xl border border-border bg-surface px-3 py-2.5 text-left hover:bg-raised ${press} ${ring}`}>
        <span className="flex items-baseline gap-2">
          <span className="font-display text-2xl font-semibold leading-none tracking-[-0.04em] text-ink tabular-nums">
            {unavailable ? <span className="text-sm font-normal tracking-normal text-faint">not reported</span> : value}
          </span>
          <span className="font-mono text-xs text-muted">{label}</span>
        </span>
        {detail && <span className="mt-1.5 block font-mono text-xs text-faint">{detail}</span>}
      </button>
    </li>
  );
}

function CompanyRows({ company, rank, share, onRequests }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const n = company.requests.length;
  const cats = company.categories.length ? company.categories.join(", ") : null;
  return (
    <>
      <tr className="hover:bg-wash/5">
        <td className="w-10 border-t border-border py-2.5 pl-4 font-mono text-xs text-faint tabular-nums">{rank}</td>
        <td className="min-w-0 border-t border-border py-2.5 pr-3">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen((o) => !o)}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-sm text-left font-medium text-ink ${ring}`}
          >
            <ChevronDown size={14} aria-hidden className={`shrink-0 text-faint transition-transform motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} />
            <span className="truncate">{company.name}</span>
          </button>
          <span className="mt-0.5 block pl-5 text-xs text-muted sm:hidden">{cats ?? "not reported"}</span>
        </td>
        <td className="hidden border-t border-border py-2.5 pr-3 text-sm text-muted sm:table-cell">{cats ?? <span className="text-faint">not reported</span>}</td>
        <td className="border-t border-border py-2.5 pr-4">
          <span className="flex items-center justify-end gap-3">
            <span aria-hidden className="hidden h-1.5 w-24 overflow-hidden rounded-sm bg-accent-soft sm:block">
              <span className="block h-full bg-accent" style={{ width: `${Math.max(2, share * 100)}%` }} />
            </span>
            <span className="font-mono text-sm text-ink tabular-nums">
              {n} <span className="text-faint">{n === 1 ? "req" : "reqs"}</span>
            </span>
            <span className="hidden w-10 text-right font-mono text-xs text-muted tabular-nums sm:inline">{Math.round(share * 100)}%</span>
          </span>
        </td>
      </tr>
      {open && (
        <tr id={panel}>
          <td />
          <td colSpan={3} className="pb-4 pr-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <h3 className="font-mono text-xs text-muted">Domains contacted</h3>
                <ul className="mt-1.5 space-y-1 font-mono text-xs">
                  {company.domains.map(([host, count]) => (
                    <li key={host} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate text-ink">
                        {host}
                        {company.cloaked.has(host) && (
                          <span className="ml-2 inline-flex items-center gap-1 font-body text-xs text-danger">
                            <TriangleAlert size={12} aria-hidden /> Disguised as the site
                          </span>
                        )}
                      </span>
                      <span className="text-faint tabular-nums">{count}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="font-mono text-xs text-muted">Requests</h3>
                <ul className="mt-1.5 space-y-1 font-mono text-xs">
                  {company.requests.slice(0, 5).map((e) => (
                    <li key={e.id} className="flex gap-2">
                      <Status status={e.status} />
                      <span className="truncate text-ink">{shortUrl(e.url)}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => onRequests({ group: "tracker", query: company.name })}
                  className={`mt-2 inline-flex items-center gap-1 rounded-sm text-xs text-accent hover:underline ${ring}`}
                >
                  {n > 5 ? `All ${n} requests` : "Open in requests"} <ArrowRight size={12} aria-hidden />
                </button>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function SortTh({ children, k, sort, setSort, className = "" }) {
  const active = sort.key === k;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      className={`sticky top-[var(--bar-h,0px)] z-10 bg-raised py-2 font-mono text-xs font-medium text-muted ${className}`}
    >
      <button
        type="button"
        onClick={() => setSort({ key: k, dir: active && sort.dir === "desc" ? "asc" : "desc" })}
        className={`inline-flex items-center gap-1 rounded-sm hover:text-ink ${active ? "text-ink" : ""} ${ring}`}
      >
        {children}
        {active && <ArrowDown size={12} aria-hidden className={sort.dir === "asc" ? "rotate-180" : ""} />}
      </button>
    </th>
  );
}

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
      <h2 id={`${id}-title`} className="font-display text-xl font-semibold tracking-tight text-ink">
        {title}
      </h2>
      {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// title/tag: optional eyebrow and tag; the shared view puts that in its own header instead.
export function Verdict({ data, entries, host, onRequests, onTab, title, tag }) {
  const report = data.report;
  const companies = useMemo(() => buildCompanies(entries), [entries]);
  const unclassified = useMemo(() => buildUnclassified(entries), [entries]);
  const [showAllCompanies, setShowAllCompanies] = useState(false);
  const [sort, setSort] = useState({ key: "requests", dir: "desc" });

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
  const rankOf = useMemo(() => new Map(companies.map((c, i) => [c.name, i + 1])), [companies]);
  const sorted = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    const by = sort.key === "name" ? (a, b) => a.name.localeCompare(b.name) : (a, b) => a.requests.length - b.requests.length || b.name.localeCompare(a.name);
    return companies.toSorted((a, b) => dir * by(a, b));
  }, [companies, sort]);
  const shown = showAllCompanies ? sorted : sorted.slice(0, 12);
  const trackerRequests = companies.reduce((sum, c) => sum + c.requests.length, 0) || 1;

  return (
    <div className="flex-1 bg-desk">
      <div className="mx-auto w-full max-w-[960px] space-y-8 px-4 py-6 sm:space-y-12 sm:px-8 sm:py-10">
        {/* 1. The verdict */}
        <section aria-labelledby="verdict-title">
          {tag}
          {title && <p className="mt-3 text-xs text-faint">{title}</p>}
          {data.trimmed && (
            <p role="note" className="mb-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-ink">
              <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
              <span>
                <span className="font-medium text-warning">Partial scan.</span> The page was very large, so some requests were left out of this copy.
              </span>
            </p>
          )}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
            {report && (
              <div data-tour="grade-sticker" className="size-28 shrink-0 sm:size-44">
                <GradeSticker grade={report.grade} trackers={n} className="size-full" />
              </div>
            )}
            <div className="min-w-0">
              <h1 id="verdict-title" className="font-display text-3xl font-semibold tracking-[-0.04em] text-ink sm:text-[40px] sm:leading-[1.05]">
                {total === 0 ? (
                  "No requests recorded"
                ) : (
                  <>
                    {n > 0 ? `${n} ${n === 1 ? "company" : "companies"} detected` : "No known trackers detected"}{" "}
                    <span className="text-faint">from {plural(total, "request")}, {otherSiteRequests ? `${otherSiteRequests} of them to other sites.` : "all to the site itself."}</span>
                  </>
                )}
              </h1>
              {total === 0 ? (
                <p className="mt-3 max-w-2xl text-muted">The page loaded nothing we could record. It may have blocked our browser or failed to load.</p>
              ) : (
                <>
                  {unclassified.length > 0 && <p className="mt-3 max-w-2xl text-muted">Including {plural(unclassified.length, "domain")} not on the tracker list.</p>}
                  <p className="mt-2 max-w-2xl text-sm text-faint">
                    A request shows a connection was made, not what data was sent.
                    {consentTool ? ` These loaded before the ${consentTool} banner was answered.` : n > 0 ? " These loaded before any consent was given." : ""}
                  </p>
                </>
              )}
              {report && <Grade report={report} />}
            </div>
          </div>
        </section>

        {/* 2. Summary: two compact panels that open the evidence */}
        {total > 0 && (
          <ul data-tour="facts" aria-label="Summary" className="grid grid-cols-2 gap-3">
            <Stat
              value={total}
              label={total === 1 ? "request" : "requests"}
              detail={`${otherSiteRequests ? `${otherSiteRequests} to other sites` : "none to other sites"} · ${sized === 0 ? "size not reported" : `${formatBytes(bytes)}${sized < total ? ` (${sized} of ${total} sized)` : ""}`}`}
              onClick={() => onRequests({})}
            />
            <Stat value={cookieTotal} unavailable={cookieTotal == null} label={cookieTotal === 1 ? "cookie" : "cookies"} detail={otherCookies != null ? `${otherCookies} from other sites` : null} onClick={() => onTab("cookies")} />
          </ul>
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
              <div className="rounded-xl border border-border bg-surface">
                <table className="w-full border-separate border-spacing-0 text-left">
                  <caption className="sr-only">Companies detected, ranked by requests</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="sticky top-[var(--bar-h,0px)] z-10 w-10 rounded-tl-xl bg-raised py-2 pl-4 font-mono text-xs font-medium text-muted">
                        #
                      </th>
                      <SortTh k="name" sort={sort} setSort={setSort}>
                        Company
                      </SortTh>
                      <th scope="col" className="sticky top-[var(--bar-h,0px)] z-10 hidden bg-raised py-2 font-mono text-xs font-medium text-muted sm:table-cell">
                        Category
                      </th>
                      <SortTh k="requests" sort={sort} setSort={setSort} className="rounded-tr-xl pr-4 text-right">
                        Requests and share
                      </SortTh>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((c) => (
                      <CompanyRows key={c.name} company={c} rank={rankOf.get(c.name)} share={c.requests.length / trackerRequests} onRequests={onRequests} />
                    ))}
                  </tbody>
                </table>
                {n > 12 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCompanies((v) => !v)}
                    className={`w-full rounded-b-xl border-t border-border px-4 py-2.5 text-sm text-muted hover:bg-wash/5 hover:text-ink ${ring}`}
                  >
                    {showAllCompanies ? "Show fewer" : `Show all ${n}`}
                  </button>
                )}
              </div>
            )}

            {unclassified.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-medium text-ink">Unclassified domains</h3>
                <p className="mt-0.5 text-xs text-faint">Other sites contacted that aren&apos;t on the tracker list.</p>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {unclassified.slice(0, 24).map(([d, count]) => (
                    <li key={d}>
                      <button
                        type="button"
                        onClick={() => onRequests({ domain: d })}
                        className={`inline-flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 font-mono text-xs text-muted hover:bg-raised hover:text-ink ${press} ${ring}`}
                      >
                        {d} <span className="text-faint tabular-nums">{count}</span>
                      </button>
                    </li>
                  ))}
                  {unclassified.length > 24 && (
                    <li>
                      <button type="button" onClick={() => onRequests({ thirdOnly: true })} className={`rounded-md px-2.5 py-1.5 text-xs text-muted hover:text-ink ${ring}`}>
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
                [`All ${total}`, {}],
                ["Other sites only", { thirdOnly: true }],
                ["Largest first", { sort: "size" }],
                ...(problems ? [[`Failed (${problems})`, { problemsOnly: true }]] : []),
                ...(media ? [[`Media (${media})`, { group: "media" }]] : []),
              ].map(([label, patch]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => onRequests(patch)}
                  className={`h-9 rounded-md border border-strong bg-surface px-3 text-sm text-ink hover:bg-raised ${press} ${ring}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <ul className="mt-3 rounded-xl border border-border bg-surface font-mono text-[13px]">
              {[...entries.filter((e) => e.tracker), ...entries.filter((e) => !e.tracker)].slice(0, 6).map((e) => (
                <li key={e.id} className="flex gap-3 border-t border-border px-4 py-2 first:border-t-0">
                  <span className="w-14 shrink-0">
                    <Status status={e.status} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-ink">{shortUrl(e.url)}</span>
                  {e.tracker && <span className="hidden shrink-0 text-muted sm:inline">{e.tracker}</span>}
                </li>
              ))}
            </ul>
            <div className="mt-4">
              <button type="button" onClick={() => onRequests({})} className={`btn btn-primary ${ring}`}>
                Open all {total} requests <ArrowRight size={14} aria-hidden />
              </button>
            </div>
          </Section>
        )}

        {/* Page capture: small, collapsible, just to recognise the page. */}
        {total > 0 && (
          <details className="group rounded-xl border border-border bg-surface">
            <summary className={`flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3 ${ring}`}>
              {data.screenshot && <img src={data.screenshot} alt="" className="h-9 w-16 rounded-md border border-border object-cover object-top" onError={(e) => (e.currentTarget.hidden = true)} />}
              <span className="min-w-0 flex-1 text-sm text-muted">
                Page capture
                <span className="text-faint">
                  {" "}
                  · {scannedAt ? `captured ${timeAgo(scannedAt)}` : "capture time unknown"}
                  {finalHost && finalHost !== host ? ` · ended on ${finalHost}` : ""}
                </span>
              </span>
              <ChevronDown size={16} aria-hidden className="text-faint transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <div className="border-t border-border p-4">
              {data.screenshot ? (
                <PageShot src={data.screenshot} host={host} imgClassName="block max-h-[420px] w-full rounded-md object-cover object-top" />
              ) : (
                <p className="text-sm text-faint">No capture was saved for this scan.</p>
              )}
            </div>
          </details>
        )}

        <p className="flex items-center gap-2 text-xs text-faint">
          <MiniFace className="size-4 text-accent" /> Scanned by Curious
        </p>
      </div>
    </div>
  );
}
