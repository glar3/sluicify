import { memo, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, ArrowUpRight, AudioLines, Ban, Check, ChevronDown, ChevronRight, CircleSlash, Film, Play, Radio } from "lucide-react";
import { GROUP_BY_KEY, formatBytes, hostOf, isProblem, isSampleHost, nameOf, plural, previewKind, rowsFor } from "../lib.js";
import { explainStatus } from "../glossary.js";

// Status as words, a glyph and a semantic colour (never colour alone).
function statusParts(entry) {
  if (entry.blocked) return { label: "blocked", Icon: Ban, tone: "text-danger" };
  if (entry.status == null) {
    if (!entry.error) return { label: "no response", Icon: CircleSlash, tone: "text-muted" };
    return isProblem(entry)
      ? { label: "failed", Icon: AlertTriangle, tone: "text-danger" }
      : { label: "cancelled", Icon: CircleSlash, tone: "text-muted" };
  }
  if (entry.status >= 400) return { label: String(entry.status), Icon: AlertTriangle, tone: "text-danger" };
  if (entry.status >= 300) return { label: String(entry.status), Icon: ArrowRight, tone: "text-muted" };
  return { label: String(entry.status), Icon: Check, tone: "text-success" };
}

export function StatusLabel({ entry }) {
  const { label, Icon, tone } = statusParts(entry);
  return (
    <span title={explainStatus(entry)} className={`inline-flex items-center gap-1.5 font-mono text-[13px] tabular-nums ${tone}`}>
      <Icon size={13} aria-hidden className="shrink-0" />
      {label}
    </span>
  );
}

const sizeText = (entry) => (entry.size == null ? "not reported" : formatBytes(entry.size));

// Same column geometry for the table and its skeleton.
function Cols() {
  return (
    <colgroup>
      <col />
      <col className="hidden md:table-column w-[24%]" />
      <col className="hidden md:table-column w-24" />
      <col className="w-28 md:w-32" />
      <col className="hidden md:table-column w-32" />
    </colgroup>
  );
}

// Pinned under the filter bar from md, where the bar is pinned too.
const TH =
  "h-9 px-3 text-left font-mono text-xs font-medium uppercase tracking-wider text-faint bg-raised border-b border-border md:sticky md:top-[calc(var(--bar-h,4.5rem)+var(--filter-h,0px))] md:z-[5]";

function Head() {
  return (
    <thead>
      <tr>
        <th scope="col" className={`${TH} pl-4`}>Name</th>
        <th scope="col" className={`${TH} hidden md:table-cell`}>Domain</th>
        <th scope="col" className={`${TH} hidden md:table-cell`}>Type</th>
        <th scope="col" className={TH}>Status</th>
        <th scope="col" className={`${TH} hidden md:table-cell pr-4 text-right`}>Size</th>
      </tr>
    </thead>
  );
}

export function RequestList({ entries, activeId, onSelect, groupSegments = false, group }) {
  const [expanded, setExpanded] = useState(() => new Set());
  const rows = rowsFor(entries, { groupSegments, expanded, group });
  const toggle = (key) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <table className="w-full table-fixed border-separate border-spacing-0 bg-surface">
      <caption className="sr-only">Requests the page made</caption>
      <Cols />
      <Head />
      <tbody>
        {rows.map((r) =>
          r.kind === "group" ? (
            <GroupRow key={`g:${r.key}`} row={r} onToggle={() => toggle(r.key)} />
          ) : (
            <Row key={r.entry.id} entry={r.entry} indent={r.indent} active={r.entry.id === activeId} onSelect={onSelect} />
          ),
        )}
      </tbody>
    </table>
  );
}

const CELL = "px-3 border-b border-border/60 align-middle";
const ROW = "h-11 cursor-pointer transition-colors duration-150 hover:bg-wash/5";

const Row = memo(function Row({ entry, active, indent, onSelect }) {
  const ref = useRef(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const group = GROUP_BY_KEY[entry.group];
  const host = hostOf(entry.url);
  const select = () => onSelect(entry.id);

  return (
    <tr
      ref={ref}
      onClick={select}
      data-host={host}
      data-tracker={entry.tracker ?? ""}
      className={`${ROW} data-[brushed]:bg-accent-soft data-[brushed]:[&>td:first-child]:shadow-[inset_2px_0_0_rgb(var(--c-accent)/0.5)] ${active ? "bg-accent-soft hover:bg-accent-soft" : ""}`}
    >
      <td className={`${CELL} pl-4 ${indent ? "pl-9" : ""} ${active ? "shadow-[inset_2px_0_0_rgb(var(--c-accent))]" : ""}`}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            select();
          }}
          aria-current={active || undefined}
          className="block w-full min-w-0 text-left rounded-sm"
        >
          <span className="block truncate font-mono text-[13px] font-medium text-ink" title={nameOf(entry.url)}>{nameOf(entry.url)}</span>
          <span className="relative block truncate font-mono text-xs text-muted md:hidden">
            {host}
            {entry.thirdParty && <span className="sr-only"> (third party)</span>}
            {" · "}
            {sizeText(entry)}
          </span>
        </button>
      </td>
      <td className={`${CELL} hidden md:table-cell`}>
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="truncate font-mono text-[13px] text-muted" title={host}>
            {host || "not reported"}
          </span>
          {entry.thirdParty && (
            <span title="Third party: a different domain from the page you scanned" className="shrink-0 inline-flex items-center gap-0.5 text-xs text-muted">
              <ArrowUpRight size={11} aria-hidden />
              <span className="sr-only">third party</span>
              <span aria-hidden className="hidden xl:inline">3rd party</span>
            </span>
          )}
        </div>
        {entry.tracker && (
          <div className="truncate text-xs text-muted" title={entry.trackerCategory ? `${entry.tracker} · ${entry.trackerCategory}` : entry.tracker}>
            {entry.tracker}
          </div>
        )}
      </td>
      <td className={`${CELL} hidden md:table-cell`}>
        <span className="inline-flex items-center gap-1.5 font-mono text-[13px] text-muted">
          {group?.label ?? entry.group}
          {previewKind(entry) && previewKind(entry) !== "dash" && <Play size={10} aria-label="Can preview" />}
        </span>
      </td>
      <td className={CELL}>
        <StatusLabel entry={entry} />
      </td>
      <td className={`${CELL} hidden md:table-cell pr-4 text-right font-mono text-[13px] tabular-nums text-muted`}>{sizeText(entry)}</td>
    </tr>
  );
});

function GroupRow({ row, onToggle }) {
  const { Icon: StatusIcon, tone } = row.failed ? statusParts({ status: 500 }) : statusParts({ status: 200 });
  const Chevron = row.open ? ChevronDown : ChevronRight;
  const count = plural(row.members.length, "segment");
  return (
    <tr onClick={onToggle} data-host={row.host} data-tracker="" className={`${ROW} data-[brushed]:bg-accent-soft data-[brushed]:[&>td:first-child]:shadow-[inset_2px_0_0_rgb(var(--c-accent)/0.5)]`}>
      <td className={`${CELL} pl-4`}>
        <button type="button" onClick={(e) => { e.stopPropagation(); onToggle(); }} aria-expanded={row.open} className="flex w-full min-w-0 items-center gap-2 text-left rounded-sm">
          <Chevron size={14} aria-hidden className="shrink-0 text-muted" />
          <span className="min-w-0">
            <span className="block truncate font-mono text-[13px] font-medium text-ink">{row.name}</span>
            <span className="block truncate font-mono text-xs text-muted">
              {count}
              <span className="md:hidden"> · {row.host}</span>
            </span>
          </span>
        </button>
      </td>
      <td className={`${CELL} hidden md:table-cell`}>
        <span className="block truncate font-mono text-[13px] text-muted">{row.host}</span>
      </td>
      <td className={`${CELL} hidden md:table-cell font-mono text-[13px] text-muted`}>Segments</td>
      <td className={CELL}>
        <span className={`inline-flex items-center gap-1.5 font-mono text-[13px] ${tone}`}>
          <StatusIcon size={13} aria-hidden />
          {row.failed ? `${row.failed} failed` : "ok"}
        </span>
      </td>
      <td className={`${CELL} hidden md:table-cell pr-4 text-right font-mono text-[13px] tabular-nums text-muted`}>
        {row.size == null ? "not reported" : formatBytes(row.size)}
      </td>
    </tr>
  );
}

export function Gallery({ entries, activeId, onSelect }) {
  const items = entries.filter((e) => previewKind(e));
  if (items.length === 0) {
    return <div className="p-12 text-center text-sm text-faint">Nothing previewable in this view.</div>;
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-4 p-4">
      {items.map((entry) => (
        <Tile key={entry.id} entry={entry} active={entry.id === activeId} onSelect={onSelect} />
      ))}
    </div>
  );
}

const MEDIA_ICONS = { video: Film, hls: Radio, dash: Radio, audio: AudioLines };

function Tile({ entry, active, onSelect }) {
  const [broken, setBroken] = useState(false);
  const kind = previewKind(entry);
  const Icon = MEDIA_ICONS[kind];

  return (
    <button
      type="button"
      onClick={() => onSelect(entry.id)}
      aria-current={active || undefined}
      className={`group text-left rounded-md border overflow-hidden bg-surface transition-colors duration-150
        ${active ? "border-accent bg-accent-soft" : "border-border hover:bg-wash/5"}`}
    >
      <div className="checker aspect-square flex items-center justify-center overflow-hidden">
        {kind === "image" && !broken && !isSampleHost(entry.url) ? (
          <img
            src={entry.url}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            className="max-w-full max-h-full object-contain"
          />
        ) : kind === "image" ? (
          <span className="font-mono text-xs text-faint">{isSampleHost(entry.url) ? "sample image" : "did not load"}</span>
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted">
            <Icon size={26} aria-hidden />
            <span className="font-mono text-xs">{kind}</span>
          </div>
        )}
      </div>
      <div className="px-2 py-2 font-mono text-xs font-medium text-ink truncate" title={nameOf(entry.url)}>{nameOf(entry.url)}</div>
    </button>
  );
}
