import { AlertTriangle, Globe, HardDrive, Radar, X } from "lucide-react";
import { formatBytes, hostOf, isProblem } from "../lib.js";
import { TRACKER_CREDIT, TRACKER_CREDIT_URL } from "../glossary.js";
import { PageShot } from "./PageShot.jsx";
import { CookieList } from "./CookieList.jsx";

// "At a glance" summary of a scan, shown when no request is selected.
export function Overview({ entries, screenshot, host, consentTool, cookies, scannedAt, onDomain, onProblems, onGroup, onClose }) {
  const totalSize = entries.reduce((sum, e) => sum + (e.size ?? 0), 0);
  const thirdParty = entries.filter((e) => e.thirdParty);
  const problems = entries.filter(isProblem);

  const trackers = new Map();
  for (const e of entries) {
    if (!e.tracker) continue;
    const t = trackers.get(e.tracker) ?? { count: 0, category: e.trackerCategory };
    t.count++;
    trackers.set(e.tracker, t);
  }

  const domains = new Map();
  for (const e of entries) {
    const h = hostOf(e.url);
    if (!h) continue;
    const d = domains.get(h) ?? { count: 0, thirdParty: e.thirdParty };
    d.count++;
    domains.set(h, d);
  }
  const topDomains = [...domains].toSorted((a, b) => b[1].count - a[1].count).slice(0, 8);

  return (
    <div className="space-y-6 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base text-zinc-100">At a glance</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close overview"
          className="lg:hidden p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/5"
        >
          <X size={16} />
        </button>
      </div>

      {screenshot && <PageShot src={screenshot} host={host} consentTool={consentTool} />}

      <div className="grid grid-cols-2 gap-3">
        <Stat icon={HardDrive} label="Downloaded" value={formatBytes(totalSize)} hint="Total of the sizes the servers reported" />
        <Stat icon={Globe} label="Domains" value={domains.size} hint={`${new Set(thirdParty.map((e) => hostOf(e.url))).size} are other domains`} />
        <Stat icon={Radar} label="Trackers" value={trackers.size} hint={trackers.size ? "Known analytics / ad services" : "None we recognise"} onClick={trackers.size ? () => onGroup("tracker") : undefined} />
        <Stat
          icon={AlertTriangle}
          label="Problems"
          value={problems.length}
          hint={problems.length ? "Failed, blocked or errored" : "Everything loaded"}
          tone={problems.length ? "text-rose-300" : undefined}
          onClick={problems.length ? onProblems : undefined}
        />
      </div>

      {trackers.size > 0 && (
        <section>
          <h3 className="text-xs text-zinc-500 mb-2">Trackers that loaded before you agreed to anything</h3>
          <ul className="flex flex-wrap gap-1.5">
            {[...trackers].map(([name, t]) => (
              <li key={name} className="text-xs text-amber-200/90 bg-amber-400/10 rounded px-2 py-1">
                {name}
                {t.category && <span className="text-amber-200/50"> · {t.category}</span>}{" "}
                <span className="font-mono text-[10px] text-amber-200/50">×{t.count}</span>
              </li>
            ))}
          </ul>
          <a
            href={TRACKER_CREDIT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-block text-[11px] text-zinc-600 hover:text-zinc-400"
          >
            {TRACKER_CREDIT}
          </a>
        </section>
      )}

      {cookies && <CookieList cookies={cookies} scannedAt={scannedAt} />}

      <section>
        <h3 className="text-xs text-zinc-500 mb-2">Busiest domains</h3>
        <ul className="rounded-md border border-border divide-y divide-border">
          {topDomains.map(([domain, d]) => (
            <li key={domain}>
              <button
                type="button"
                onClick={() => onDomain(domain)}
                className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/[0.03]"
                title={`Show only requests to ${domain}`}
              >
                {d.thirdParty && <span className="size-1.5 rounded-full bg-amber-300/70 shrink-0" aria-label="Third party" />}
                <span className="font-mono text-xs text-zinc-300 truncate flex-1">{domain}</span>
                <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{d.count}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-zinc-600">
          <span className="inline-block size-1.5 rounded-full bg-amber-300/70 mr-1.5 align-middle" />
          Third party: a different domain from the page you scanned.
        </p>
      </section>

      <p className="text-[11px] text-zinc-600 hidden lg:block">Select a request on the left to inspect it. Press ? for shortcuts.</p>
    </div>
  );
}

function Stat({ icon: Icon, label, value, hint, tone, onClick }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`text-left rounded-md border border-border bg-panel p-3 ${onClick ? "hover:border-zinc-600" : ""}`}
    >
      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
        <Icon size={12} aria-hidden /> {label}
      </div>
      <div className={`font-display text-xl mt-1 tabular-nums ${tone ?? "text-zinc-100"}`}>{value}</div>
      <div className="text-[11px] text-zinc-600 mt-0.5">{hint}</div>
    </Tag>
  );
}
