import { useId, useMemo, useState } from "react";
import { ArrowRight, ChevronDown, TriangleAlert } from "lucide-react";
import { GradeSticker } from "./GradeSticker.jsx";
import { PageShot } from "./PageShot.jsx";
import { MiniFace } from "./Window.jsx";
import { companyPurpose, formatBytes, hostOf, plural } from "../lib.js";

// The scan report: the verdict first, who the page connected to, then the numbers and the page capture
// folded away. Everything it says is counted from the requests the page actually made; nothing is inferred
// about what was sent. The full request list is the Requests tab, not repeated here.

const ring = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const press = "transition-colors duration-150 ease-sluice";
const SHOWN = 8;

// One row per company, however many categories it falls under. Ranked by requests, then name.
function buildCompanies(entries) {
  const byName = new Map();
  for (const e of entries) {
    if (!e.tracker) continue;
    const c = byName.get(e.tracker) ?? { name: e.tracker, categories: new Set(), requests: 0, cloaked: false };
    if (e.trackerCategory) c.categories.add(e.trackerCategory);
    c.requests += 1;
    if (e.trackerCloaked) c.cloaked = true;
    byName.set(e.tracker, c);
  }
  return [...byName.values()]
    .map((c) => ({ ...c, categories: [...c.categories].toSorted() }))
    .toSorted((a, b) => b.requests - a.requests || a.name.localeCompare(b.name));
}

// Other sites the page talked to that aren't on the tracker list: shown separately, because
// "unrecognised" isn't the same as "harmless".
function buildUnclassified(entries) {
  const byHost = new Map();
  for (const e of entries) {
    if (e.tracker || !e.thirdParty || !/^https?:/i.test(e.url)) continue;
    const host = hostOf(e.url);
    if (host) byHost.set(host, (byHost.get(host) ?? 0) + 1);
  }
  return [...byHost].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// The one short reason under the verdict, counted from this scan (no claim about consent or what was sent).
function reasonFor(n, otherSites, unclassified) {
  if (n > 0) return `Connected to ${n} known tracking ${n === 1 ? "company" : "companies"}${otherSites ? `, among ${plural(otherSites, "other site")}` : ""}.`;
  if (unclassified > 0) return `No known trackers, but ${plural(unclassified, "domain")} not on the tracker list.`;
  return otherSites ? `No known trackers among ${plural(otherSites, "other site")}.` : "Everything came from the site itself.";
}

// The score and the scoring rules.
function GradeRules({ report }) {
  const id = useId();
  return (
    <div>
      <p className="text-sm font-medium text-ink">
        {report.label} · <span className="font-mono tabular-nums">{report.score}/100</span>
      </p>
      <p className="mt-1 text-sm text-muted">The score starts at 100 and loses points for each rule below. It is a summary of what was observed, not a security audit.</p>
      <ul aria-labelledby={id} className="mt-3 space-y-2 text-sm">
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
    </div>
  );
}

function Stat({ value, label, detail, onClick, unavailable }) {
  return (
    <li>
      <button type="button" onClick={onClick} className={`flex h-full min-h-11 w-full flex-col items-start rounded-xl border border-border bg-surface p-4 text-left hover:bg-raised ${press} ${ring}`}>
        <span className="flex items-baseline gap-2">
          <span className="font-display text-2xl font-semibold leading-none tracking-[-0.04em] text-ink tabular-nums">
            {unavailable ? <span className="text-sm font-normal tracking-normal text-faint">not reported</span> : value}
          </span>
          <span className="font-mono text-xs text-muted">{label}</span>
        </span>
        {detail && <span className="mt-2 block font-mono text-xs text-faint">{detail}</span>}
      </button>
    </li>
  );
}

// A closed-by-default section: a title line, and the detail once opened.
function Fold({ title, hint, children, ...rest }) {
  return (
    <details className="group rounded-xl border border-border bg-surface" {...rest}>
      <summary className={`flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-2 ${ring}`}>
        <span className="min-w-0 flex-1 text-sm font-medium text-ink">
          {title}
          {hint && <span className="ml-2 font-normal text-faint">{hint}</span>}
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-faint transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}

// title/tag: optional eyebrow and tag; the shared view puts that in its own header instead.
export function Verdict({ data, entries, host, onRequests, onTab, title, tag }) {
  const report = data.report;
  const companies = useMemo(() => buildCompanies(entries), [entries]);
  const unclassified = useMemo(() => buildUnclassified(entries), [entries]);
  const [showAll, setShowAll] = useState(false);
  const otherSites = report?.counts?.thirdPartySites ?? new Set(entries.filter((e) => e.thirdParty && /^https?:/i.test(e.url)).map((e) => hostOf(e.url))).size;

  const total = data.total ?? entries.length;
  const sized = entries.filter((e) => e.size != null).length;
  const bytes = entries.reduce((sum, e) => sum + (e.size ?? 0), 0);
  const cookieTotal = Array.isArray(data.cookies) ? data.cookies.length : data.cookies?.total;
  const otherCookies = Array.isArray(data.cookies) ? data.cookies.filter((c) => c.thirdParty).length : data.cookies?.thirdParty;
  const finalHost = hostOf(data.finalUrl ?? "");
  const n = companies.length;
  const shown = showAll ? companies : companies.slice(0, SHOWN);
  const headline = total === 0 ? "No requests recorded" : (report?.label ?? (n > 0 ? "Trackers detected" : "No known trackers"));

  return (
    <div className="flex-1 bg-desk">
      <div className="mx-auto w-full max-w-[760px] space-y-8 px-4 py-6 sm:space-y-10 sm:px-6 sm:py-10">
        {/* 1. The verdict */}
        <section aria-labelledby="verdict-title">
          {tag}
          {title && <p className="mt-4 text-xs text-faint">{title}</p>}
          {data.trimmed && (
            <p role="note" className="mb-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-ink">
              <TriangleAlert size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
              <span>
                <span className="font-medium text-warning">Partial scan.</span> The page was very large, so some requests were left out of this copy.
              </span>
            </p>
          )}
          <div className="flex items-center gap-4 sm:gap-6">
            {report && (
              <div data-tour="grade-sticker" className="size-24 shrink-0 sm:size-36">
                <GradeSticker grade={report.grade} trackers={n} className="size-full" />
              </div>
            )}
            <div className="min-w-0">
              <h1 id="verdict-title" className="font-display text-3xl font-semibold leading-[1.05] tracking-[-0.04em] text-ink sm:text-[40px]">
                {headline}
              </h1>
              {total === 0 ? (
                <p className="mt-3 max-w-xl text-muted">The page loaded nothing we could record. It may have blocked our browser or failed to load.</p>
              ) : (
                <>
                  <p className="mt-3 max-w-xl text-[15px] text-ink">{reasonFor(n, otherSites, unclassified.length)}</p>
                  <p className="mt-1 max-w-xl text-sm text-muted">We detected connections. We can&apos;t confirm what data was sent.</p>
                </>
              )}
            </div>
          </div>
        </section>

        {/* 2. Who the page connected to */}
        {total > 0 && (
          <section id="companies" aria-labelledby="companies-title" data-tour="companies" className="scroll-mt-28">
            <h2 id="companies-title" className="font-display text-xl font-semibold tracking-tight text-ink">
              Companies contacted
            </h2>
            {n === 0 ? (
              <p className="mt-3 text-sm text-muted">No known tracking companies were detected on this visit.{unclassified.length > 0 ? " Other sites it contacted are listed under Scan numbers and grading." : ""}</p>
            ) : (
              <div className="mt-3 rounded-xl border border-border bg-surface">
                <ul className="divide-y divide-border">
                  {shown.map((c) => (
                    <li key={c.name} className="flex min-h-14 items-center gap-3 px-4 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink">{c.name}</p>
                        <p className="truncate text-sm text-muted">{companyPurpose(c.categories)}</p>
                        {c.cloaked && (
                          <p className="mt-0.5 flex items-center gap-1 text-xs text-danger">
                            <TriangleAlert size={12} aria-hidden /> Some connections look like the site&apos;s own address
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onRequests({ group: "tracker", query: c.name })}
                        aria-label={`Requests to ${c.name}`}
                        className={`inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-muted hover:text-ink fine:min-h-8 ${ring}`}
                      >
                        Requests <ArrowRight size={13} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
                {n > SHOWN && (
                  <button type="button" onClick={() => setShowAll((v) => !v)} className={`h-11 w-full rounded-b-xl border-t border-border px-4 text-sm text-muted hover:bg-wash/5 hover:text-ink ${ring}`}>
                    {showAll ? "Show fewer" : `Show all ${n}`}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {/* 3. Supporting material, folded */}
        {total > 0 && (
          <Fold title="Scan numbers and grading" data-tour="facts">
            <div className="space-y-6">
              <ul aria-label="Summary" className="grid grid-cols-2 gap-3">
                <Stat
                  value={total}
                  label={total === 1 ? "request" : "requests"}
                  detail={sized === 0 ? "size not reported" : `${formatBytes(bytes)}${sized < total ? ` (${sized} of ${total} sized)` : ""}`}
                  onClick={() => onRequests({})}
                />
                <Stat value={cookieTotal} unavailable={cookieTotal == null} label={cookieTotal === 1 ? "cookie" : "cookies"} detail={otherCookies != null ? `${otherCookies} from other sites` : null} onClick={() => onTab("cookies")} />
              </ul>
              {report && <GradeRules report={report} />}
              {unclassified.length > 0 && (
                <div>
                  <h3 className="text-sm font-medium text-ink">Other sites not on the tracker list</h3>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {unclassified.slice(0, 24).map(([d, count]) => (
                      <li key={d}>
                        <button
                          type="button"
                          onClick={() => onRequests({ domain: d })}
                          className={`inline-flex h-11 fine:h-8 items-center gap-2 rounded-md border border-border bg-surface px-2 font-mono text-xs text-muted hover:bg-raised hover:text-ink ${press} ${ring}`}
                        >
                          {d} <span className="text-faint tabular-nums">{count}</span>
                        </button>
                      </li>
                    ))}
                    {unclassified.length > 24 && (
                      <li>
                        <button type="button" onClick={() => onRequests({ thirdOnly: true })} className={`h-11 fine:h-8 rounded-md px-2 text-xs text-muted hover:text-ink ${ring}`}>
                          +{unclassified.length - 24} more
                        </button>
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          </Fold>
        )}

        {total > 0 && (
          <Fold title="Page screenshot" hint={finalHost && finalHost !== host ? `ended on ${finalHost}` : null}>
            {data.screenshot ? (
              <PageShot src={data.screenshot} host={host} imgClassName="block max-h-[420px] w-full rounded-md object-cover object-top" />
            ) : (
              <p className="text-sm text-muted">No screenshot is available for this scan.</p>
            )}
          </Fold>
        )}

        <p className="flex items-center gap-2 text-xs text-faint">
          <MiniFace className="size-4 text-accent" /> Scanned by Curious
        </p>
      </div>
    </div>
  );
}
