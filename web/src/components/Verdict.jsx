import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { Window } from "./Window.jsx";
import { GradeSticker } from "./GradeSticker.jsx";
import { PageShot } from "./PageShot.jsx";
import { CONSENT_HELP } from "../glossary.js";
import { formatBytes, hostOf, isProblem } from "../lib.js";

const MAX_WINDOWS = 4;
const MAX_ROWS = 6;

// Trackers grouped by what they do: [{ category, requests, companies: [[name, count]] }]
function groupTrackers(entries) {
  const byCat = new Map();
  for (const e of entries) {
    if (!e.tracker) continue;
    const cat = e.trackerCategory || "tracking";
    const g = byCat.get(cat) ?? { category: cat, requests: 0, companies: new Map() };
    g.requests++;
    g.companies.set(e.tracker, (g.companies.get(e.tracker) ?? 0) + 1);
    byCat.set(cat, g);
  }
  const groups = [...byCat.values()]
    .map((g) => ({ ...g, companies: [...g.companies].toSorted((a, b) => b[1] - a[1]) }))
    .toSorted((a, b) => b.requests - a.requests);
  if (groups.length <= MAX_WINDOWS) return groups;
  // Fold the smallest categories into one window so the desk stays readable.
  const rest = groups.slice(MAX_WINDOWS - 1);
  const merged = {
    category: "other trackers",
    kinds: rest.map((g) => g.category).join(", "),
    requests: rest.reduce((n, g) => n + g.requests, 0),
    companies: rest.flatMap((g) => g.companies).toSorted((a, b) => b[1] - a[1]),
  };
  return [...groups.slice(0, MAX_WINDOWS - 1), merged];
}

function Fact({ children, onClick, title, tone = "" }) {
  const cls = `inline-flex items-center h-9 px-3 rounded-lg border border-edge bg-win font-mono text-[13px] ${tone || "text-zinc-200"}`;
  return onClick ? (
    <button type="button" onClick={onClick} title={title} className={`${cls} hover:border-zinc-600`}>
      {children}
    </button>
  ) : (
    <span title={title} className={cls}>
      {children}
    </span>
  );
}

function CompanyWindow({ group, onCompany, onMore, tilt }) {
  const shown = group.companies.slice(0, MAX_ROWS);
  const top = shown[0]?.[1] ?? 1;
  const n = group.companies.length;
  return (
    <Window
      title={`${group.category} — ${n} ${n === 1 ? "company" : "companies"}`}
      right={`${group.requests} req`}
      tilt={tilt}
      bodyClassName="px-4 py-3 font-mono text-[13px]"
    >
      {group.kinds && <div className="mb-1.5 font-body text-xs text-zinc-500 truncate">{group.kinds}</div>}
      <ul className="space-y-0.5">
        {shown.map(([name, count]) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => onCompany(name)}
              className="w-full flex items-center gap-3 py-1 text-left text-zinc-300 hover:text-zinc-50"
            >
              <span className="flex-1 truncate">{name}</span>
              <span className="h-1.5 rounded-full bg-rose-400/85" style={{ width: `${Math.max(6, (count / top) * 90)}px` }} />
              <span className="w-7 text-right text-zinc-100 tabular-nums">{count}</span>
            </button>
          </li>
        ))}
      </ul>
      {n > MAX_ROWS && (
        <button type="button" onClick={onMore} className="mt-1.5 text-xs text-zinc-500 hover:text-zinc-200">
          + {n - MAX_ROWS} more
        </button>
      )}
    </Window>
  );
}

function LogWindow({ entries, total, onOpen }) {
  // Show trackers first: they're the interesting lines.
  const lines = [...entries.filter((e) => e.tracker), ...entries.filter((e) => !e.tracker)].slice(0, 4);
  return (
    <Window
      title={`requests.log — ${total}`}
      right={
        <button type="button" onClick={onOpen} className="inline-flex items-center gap-1 text-cyan-200 hover:text-cyan-100">
          open <ArrowRight size={12} />
        </button>
      }
      bodyClassName="px-4 py-3 font-mono text-[12.5px] leading-7 overflow-hidden"
    >
      {lines.map((e) => {
        let shortUrl = e.url;
        try {
          const u = new URL(e.url);
          shortUrl = u.host + u.pathname;
        } catch {
          // keep the raw URL
        }
        return (
          <div key={e.id} className="flex gap-3 whitespace-nowrap">
            <span className={e.status && e.status < 400 ? "text-emerald-300" : "text-rose-300"}>{e.status ?? "—"}</span>
            <span className="truncate text-zinc-300">{shortUrl}</span>
            {e.tracker && <span className="shrink-0 text-rose-300">{e.tracker}</span>}
          </div>
        );
      })}
    </Window>
  );
}

// title/tag: a shared copy gets its own window title and a passed-along tag.
export function Verdict({ data, entries, host, onRequests, onTab, title, tag }) {
  const report = data.report;
  const groups = useMemo(() => groupTrackers(entries), [entries]);
  const watching = report?.counts.trackers ?? 0;
  const finalHost = hostOf(data.finalUrl ?? "");
  const problems = entries.filter(isProblem).length;
  const otherSites = report?.counts.thirdPartySites ?? 0;
  // A saved scan has the cookie list; a shared copy only has the counts.
  const cookieTotal = Array.isArray(data.cookies) ? data.cookies.length : (data.cookies?.total ?? 0);
  const otherCookies = Array.isArray(data.cookies) ? data.cookies.filter((c) => c.thirdParty).length : (data.cookies?.thirdParty ?? 0);

  return (
    <div className="flex-1 px-4 sm:px-8 py-8 lg:py-10 grid gap-10 lg:gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)] xl:grid-cols-[minmax(0,1fr)_minmax(0,480px)] max-w-[1500px] w-full mx-auto">
      <div className="min-w-0">
        <div className="relative">
          {tag}
          <Window title={title ?? `${host} — what Curious saw`} right={finalHost && finalHost !== host ? finalHost : undefined} tilt={-0.6}>
            {data.screenshot ? (
              <PageShot src={data.screenshot} host={host}>
                <img src={data.screenshot} alt={`Screenshot of ${host} as Sluicify loaded it`} className="block w-full" />
              </PageShot>
            ) : (
              <div className="aspect-video grid place-items-center font-mono text-sm text-zinc-500">no screenshot</div>
            )}
          </Window>
          {report && (
            <div data-tour="grade-sticker" className="absolute -top-8 -right-3 sm:-top-12 sm:-right-8 w-28 h-28 sm:w-44 sm:h-44 lg:w-52 lg:h-52 z-10">
              <GradeSticker grade={report.grade} trackers={watching} tilt={7} className="w-full h-full" />
            </div>
          )}
        </div>

        <h1 className="mt-8 font-display font-bold tracking-tight text-3xl sm:text-[40px] leading-[1.08]">
          {watching > 0 ? (
            <>
              <span className="text-rose-400">
                {watching} {watching === 1 ? "company was" : "companies were"}
              </span>{" "}
              watching.
            </>
          ) : (
            <>
              <span className="text-emerald-300">Nobody</span> else was watching.
            </>
          )}
        </h1>

        <div data-tour="facts" className="mt-5 flex flex-wrap gap-2">
          {report?.consent?.tool && watching > 0 && (
            <Fact tone="text-rose-200" title={CONSENT_HELP}>
              before you answered {report.consent.tool}
            </Fact>
          )}
          <Fact onClick={() => onTab("cookies")} title="Cookies the page set">
            {cookieTotal} {cookieTotal === 1 ? "cookie" : "cookies"}{otherCookies ? ` · ${otherCookies} from others` : ""}
          </Fact>
          <Fact onClick={() => onRequests({ thirdOnly: true })} title="Requests to other sites">
            {otherSites} other sites
          </Fact>
          <Fact onClick={() => onRequests({ sort: "size" })} title="Largest requests first">
            {formatBytes(report?.counts.bytes ?? 0)}
          </Fact>
          {problems > 0 && (
            <Fact onClick={() => onRequests({ problemsOnly: true })} title="Failed or blocked requests">
              {problems} failed
            </Fact>
          )}
        </div>

        <div className="mt-8">
          <LogWindow entries={entries} total={data.total} onOpen={() => onRequests({})} />
        </div>
      </div>

      <div data-tour="companies" className="min-w-0 space-y-6">
        {groups.length > 0 ? (
          groups.map((g, i) => (
            <CompanyWindow
              key={g.category}
              group={g}
              tilt={[0.8, -0.7, 0.5, -0.4][i]}
              onCompany={(name) => onRequests({ group: "tracker", query: name })}
              onMore={() => onRequests({ group: "tracker" })}
            />
          ))
        ) : (
          <Window title="trackers — 0" bodyClassName="px-5 py-6 text-center">
            <div className="font-display text-xl">Just the page.</div>
            <div className="mt-1 font-mono text-xs text-zinc-500">no known trackers loaded</div>
          </Window>
        )}
      </div>
    </div>
  );
}
