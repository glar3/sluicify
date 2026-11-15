import { useEffect, useMemo, useState } from "react";
import { Eye, Loader2 } from "lucide-react";
import { api } from "../api.js";
import { Window } from "./Window.jsx";
import { GradeSticker } from "./GradeSticker.jsx";
import { PageShot } from "./PageShot.jsx";
import { Gallery } from "./ResultsList.jsx";
import { formatBytes, formatDate, hostOf, plural, previewKind, timeLeft } from "../lib.js";

const STATES = {
  invalid: ["This link isn't complete.", "Check you copied the whole address, including the part after #."],
  missing: ["This link doesn't exist.", "It may have been deleted, or the scan it showed was removed."],
  revoked: ["This link was turned off.", "Whoever shared it revoked it."],
  expired: ["This link has expired.", "Shared scans only last a limited time."],
  unavailable: ["Couldn't load this right now.", "Try again in a moment."],
};

// /s#<id>: a frozen, read-only copy someone shared. Reading it never scans.
const shareId = () => window.location.hash.slice(1);
const validId = (id) => /^[A-Za-z0-9_-]{22}$/.test(id);

export function SharedView() {
  const [state, setState] = useState(() => ({ status: validId(shareId()) ? "loading" : "invalid" }));
  const [previews, setPreviews] = useState(false);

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
        <Window title="shared scan" className="w-full max-w-md" bodyClassName="p-6 text-center">
          <h1 className="font-display text-xl">{title}</h1>
          <p className="mt-2 text-sm text-zinc-400">{line}</p>
          <a href="/" className="mt-5 inline-block text-sm text-cyan-200 underline underline-offset-2">
            Scan a page yourself
          </a>
        </Window>
      </div>
    );
  }
  return <SharedScan share={state.share} previews={previews} onPreviews={() => setPreviews(true)} />;
}

function SharedScan({ share, previews, onPreviews }) {
  const host = hostOf(share.url?.url ?? "") || "this page";
  const report = share.report;
  const watching = report?.counts?.trackers ?? 0;
  const entries = useMemo(
    () => share.requests.map((r, id) => ({ ...r, id, contentType: r.mime, trackerCloaked: r.cloaked })),
    [share.requests],
  );
  const media = entries.filter((e) => previewKind(e));
  const counts = new Map();
  for (const e of entries) if (e.tracker) counts.set(e.tracker, (counts.get(e.tracker) ?? 0) + 1);
  const companies = [...counts].toSorted((a, b) => b[1] - a[1]);
  const mediaHosts = [...new Set(media.map((e) => hostOf(e.url)).filter(Boolean))];

  return (
    <div className="flex-1 px-4 sm:px-8 py-8 max-w-[1200px] w-full mx-auto space-y-8">
      <div className="rounded-lg border border-edge bg-win px-4 py-3 text-sm text-zinc-300 flex flex-wrap gap-x-4 gap-y-1">
        <span>
          Shared, read-only copy. Captured <strong className="text-zinc-100">{formatDate(share.capturedAt)}</strong>.
        </span>
        <span>
          Link expires {timeLeft(share.expiresAt)} ({formatDate(share.expiresAt)}).
        </span>
      </div>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <div className="min-w-0">
          <div className="relative">
            <Window title={`${host} — what Curious saw`} right={share.finalHost && share.finalHost !== host ? share.finalHost : undefined}>
              {share.screenshot ? (
                <PageShot src={share.screenshot} host={host}>
                  <img src={share.screenshot} alt={`Screenshot of ${host} when it was scanned`} className="block w-full" />
                </PageShot>
              ) : (
                <div className="aspect-video grid place-items-center font-mono text-sm text-zinc-500">no screenshot shared</div>
              )}
            </Window>
            {report?.grade && (
              <GradeSticker
                grade={report.grade}
                trackers={watching}
                tilt={7}
                className="absolute -top-8 -right-3 sm:-top-12 sm:-right-8 w-28 h-28 sm:w-40 sm:h-40 z-10"
              />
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
          <ul className="mt-5 flex flex-wrap gap-2 font-mono text-[13px] text-zinc-200">
            {[
              `${plural(share.cookies.total, "cookie")}${share.cookies.thirdParty ? ` · ${share.cookies.thirdParty} from others` : ""}`,
              plural(report?.counts?.thirdPartySites ?? 0, "other site"),
              formatBytes(report?.counts?.bytes ?? 0),
              plural(share.total, "request"),
            ].map((t) => (
              <li key={t} className="h-9 px-3 inline-flex items-center rounded-lg border border-edge bg-win">
                {t}
              </li>
            ))}
          </ul>
        </div>

        <Window title={`trackers — ${companies.length}`} bodyClassName="px-4 py-3 font-mono text-[13px]">
          {companies.length ? (
            <ul className="space-y-1">
              {companies.slice(0, 15).map(([name, n]) => (
                <li key={name} className="flex gap-3 text-zinc-300">
                  <span className="flex-1 truncate">{name}</span>
                  <span className="text-zinc-100 tabular-nums">{n}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="py-4 text-center font-display text-lg">Just the page.</div>
          )}
        </Window>
      </div>

      {media.length > 0 && (
        <Window title={`media — ${media.length}`} bodyClassName={previews ? "" : "p-5"}>
          {previews ? (
            <Gallery entries={media} activeId={null} onSelect={() => {}} />
          ) : (
            <div className="space-y-3 text-sm text-zinc-300">
              <p>
                Previews load straight from {mediaHosts.slice(0, 3).join(", ")}
                {mediaHosts.length > 3 ? ` and ${mediaHosts.length - 3} more` : ""}, which can see your IP address. They may
                no longer work: links like these often expire.
              </p>
              <button
                type="button"
                onClick={onPreviews}
                className="h-9 px-3 rounded-lg border border-edge text-sm font-semibold text-zinc-100 hover:border-zinc-500 inline-flex items-center gap-2"
              >
                <Eye size={14} aria-hidden /> Load previews
              </button>
            </div>
          )}
        </Window>
      )}

      <Window title={`requests.log — ${share.total}`} bodyClassName="overflow-x-auto">
        <table className="w-full font-mono text-[12.5px]">
          <caption className="sr-only">Every request the page made, with query strings removed</caption>
          <thead className="text-left text-zinc-500">
            <tr>
              <th scope="col" className="px-4 py-2 font-normal">status</th>
              <th scope="col" className="px-2 py-2 font-normal">address</th>
              <th scope="col" className="px-2 py-2 font-normal hidden sm:table-cell">kind</th>
              <th scope="col" className="px-4 py-2 font-normal">tracker</th>
            </tr>
          </thead>
          <tbody>
            {entries.slice(0, 500).map((e) => (
              <tr key={e.id} className="border-t border-edge/60">
                <td className={`px-4 py-1.5 ${e.status && e.status < 400 ? "text-emerald-300" : "text-rose-300"}`}>{e.status ?? e.failed ?? "—"}</td>
                <td className="px-2 py-1.5 text-zinc-300 max-w-[50vw] truncate" title={e.url}>
                  {e.url.replace(/^https?:\/\//, "")}
                  {e.query ? "?…" : ""}
                </td>
                <td className="px-2 py-1.5 text-zinc-500 hidden sm:table-cell">{e.group}</td>
                <td className="px-4 py-1.5 text-rose-300 truncate">{e.tracker ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {entries.length > 500 && <p className="px-4 py-3 text-xs text-zinc-500">Showing the first 500 of {entries.length}.</p>}
      </Window>
    </div>
  );
}
