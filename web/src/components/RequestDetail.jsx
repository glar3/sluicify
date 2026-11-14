import { Check, Copy, ExternalLink, MousePointerClick, SquareTerminal, X } from "lucide-react";
import { MediaPreview } from "./MediaPreview.jsx";
import { formatBytes, hostOf, statusTone, toCurl } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";

export function RequestDetail({ entry, thirdParty, onClose }) {
  const { copied, copy } = useCopy();

  if (!entry) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 text-zinc-600 text-sm">
        <MousePointerClick size={20} />
        Select a request to inspect it
        <span className="font-mono text-[11px] text-zinc-700">↑ ↓ to move · / to search</span>
      </div>
    );
  }

  const params = (() => {
    try {
      return [...new URL(entry.url).searchParams];
    } catch {
      return [];
    }
  })();
  const headers = Object.entries(entry.headers ?? {});

  return (
    <div className="space-y-5 text-sm">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1">
            <span className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${statusTone(entry.status)}`}>
              {entry.status ?? "no response"}
            </span>
            <span className="font-mono text-[11px] text-zinc-500">{entry.method}</span>
            {thirdParty && (
              <span className="text-[10px] uppercase tracking-wider text-amber-300/80 bg-amber-400/10 px-1.5 py-0.5 rounded">
                3rd party
              </span>
            )}
          </div>
          <div className="font-display text-base text-zinc-100 truncate">{hostOf(entry.url)}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/5"
        >
          <X size={16} />
        </button>
      </div>

      <MediaPreview key={entry.url} entry={entry} />

      <div>
        <div className="font-mono text-xs text-zinc-300 break-all bg-panel border border-border rounded-md p-3 max-h-32 overflow-y-auto">
          {entry.url}
        </div>
        <div className="flex flex-wrap gap-2 mt-2">
          <Action onClick={() => copy(entry.url, "url")} icon={copied === "url" ? Check : Copy}>
            {copied === "url" ? "Copied" : "Copy URL"}
          </Action>
          <Action onClick={() => copy(toCurl(entry), "curl")} icon={copied === "curl" ? Check : SquareTerminal}>
            {copied === "curl" ? "Copied" : "Copy as cURL"}
          </Action>
          <a
            href={entry.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-border text-xs text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
          >
            <ExternalLink size={13} /> Open
          </a>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Meta label="Type">{entry.type}</Meta>
        <Meta label="Size">{formatBytes(entry.size)}</Meta>
        <Meta label="Content-Type" wide>
          {entry.contentType ?? "—"}
        </Meta>
      </dl>

      {params.length > 0 && (
        <Section title={`Query parameters (${params.length})`} open>
          <KeyValues rows={params} />
        </Section>
      )}

      {headers.length > 0 && (
        <Section title={`Request headers (${headers.length})`}>
          <KeyValues rows={headers} />
        </Section>
      )}
    </div>
  );
}

function Action({ onClick, icon: Icon, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-border text-xs text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
    >
      <Icon size={13} /> {children}
    </button>
  );
}

function Meta({ label, wide, children }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-[11px] text-zinc-500 mb-0.5">{label}</dt>
      <dd className="font-mono text-xs text-zinc-200 break-all">{children}</dd>
    </div>
  );
}

function Section({ title, open, children }) {
  return (
    <details open={open} className="group">
      <summary className="cursor-pointer select-none text-xs text-zinc-400 hover:text-zinc-200 mb-2">{title}</summary>
      {children}
    </details>
  );
}

function KeyValues({ rows }) {
  return (
    <div className="space-y-1 rounded-md border border-border bg-panel p-3">
      {rows.map(([k, v], i) => (
        <div key={i} className="font-mono text-[11px] flex gap-2">
          <span className="text-zinc-500 shrink-0">{k}</span>
          <span className={`break-all ${v === "[redacted]" ? "text-amber-300/70 italic" : "text-zinc-300"}`}>{String(v)}</span>
        </div>
      ))}
    </div>
  );
}
