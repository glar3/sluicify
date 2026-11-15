import { Check, Copy, ExternalLink, Radar, SquareTerminal, X } from "lucide-react";
import { MediaPreview } from "./MediaPreview.jsx";
import { GROUP_BY_KEY, formatBytes, hostOf, isProblem, previewKind, safeHref, statusTone, toCurl } from "../lib.js";
import { CONSENT_HELP, GROUP_HELP, HEADER_HELP, TYPE_HELP, explainParam, explainStatus } from "../glossary.js";
import { useCopy } from "../hooks/useCopy.js";

// shared: this is someone's shared copy. previews/onPreviews: whether media
// may load from its host yet (shared pages ask first).
export function RequestDetail({ entry, onClose, shared = false, previews = true, onPreviews }) {
  const { copied, copy } = useCopy();

  const params = shared
    ? (entry.params ?? []).map((name) => [name, NOT_SHARED])
    : (() => {
        try {
          return [...new URL(entry.url).searchParams];
        } catch {
          return [];
        }
      })();
  const headers = Object.entries(entry.headers ?? {});
  const href = safeHref(entry.url);
  const group = GROUP_BY_KEY[entry.group];

  return (
    <div className="space-y-5 text-sm">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${entry.blocked ? "text-rose-300 bg-rose-400/10" : statusTone(entry.status)}`}>
              {entry.blocked ? "blocked" : entry.status ?? "failed"}
            </span>
            <span className="font-mono text-[11px] text-zinc-500">{entry.method}</span>
            {entry.thirdParty && (
              <span className="text-[10px] uppercase tracking-wider text-amber-300/80 bg-amber-400/10 px-1.5 py-0.5 rounded">
                3rd party
              </span>
            )}
          </div>
          <div className="font-display text-base text-zinc-100 truncate">{hostOf(entry.url) || entry.url.slice(0, 40)}</div>
          <div className={`text-xs mt-0.5 ${isProblem(entry) ? "text-rose-300/90" : "text-zinc-500"}`}>{explainStatus(entry)}</div>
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

      {entry.tracker && (
        <div className="flex gap-2.5 rounded-md bg-amber-400/[0.07] border border-amber-400/20 p-3 text-xs text-amber-100/90">
          <Radar size={14} className="shrink-0 mt-0.5 text-amber-300" />
          <div>
            <div className="font-medium">
              {entry.tracker}
              {entry.trackerCategory && <span className="font-normal text-amber-100/60"> · {entry.trackerCategory}</span>}
            </div>
            {entry.trackerCloaked && (
              <div className="text-amber-100/80 mt-1">
                Disguised: this looks like part of the site, but the address points to {entry.tracker}.
              </div>
            )}
            <div className="text-amber-100/60">{GROUP_HELP.tracker}</div>
            <div className="text-amber-100/60 mt-1">Loaded before any consent was given. {CONSENT_HELP}</div>
          </div>
        </div>
      )}

      {previews || !previewKind(entry) ? (
        <MediaPreview key={entry.url} entry={entry} />
      ) : (
        <div className="rounded-md border border-edge bg-panel p-3 text-xs text-zinc-400">
          Previews load from {hostOf(entry.url) || "the site"}, which can see your IP address.{" "}
          <button type="button" onClick={onPreviews} className="text-cyan-200 underline underline-offset-2">
            load previews
          </button>
        </div>
      )}

      <div>
        <div className="font-mono text-xs text-zinc-300 break-all bg-panel border border-border rounded-md p-3 max-h-32 overflow-y-auto">
          {entry.url}
        </div>
        <div className="flex flex-wrap gap-2 mt-2">
          <Action onClick={() => copy(entry.url, "url")} icon={copied === "url" ? Check : Copy} hint="c">
            {copied === "url" ? "Copied" : "Copy URL"}
          </Action>
          {!shared && (
            <Action onClick={() => copy(toCurl(entry), "curl")} icon={copied === "curl" ? Check : SquareTerminal}>
              {copied === "curl" ? "Copied" : "Copy as cURL"}
            </Action>
          )}
          {href && (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-border text-xs text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
            >
              <ExternalLink size={13} /> Open <kbd className="font-mono text-[10px] text-zinc-600">o</kbd>
            </a>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Meta label="Kind">{group?.label ?? entry.group}</Meta>
        <Meta label="Size">{formatBytes(entry.size)}</Meta>
        <Meta label="Loaded as">{TYPE_HELP[entry.type] ?? entry.type}</Meta>
        <Meta label="Format">{entry.contentType?.split(";")[0] ?? "—"}</Meta>
      </dl>
      {GROUP_HELP[entry.group] && <p className="-mt-2 text-[11px] text-zinc-600">{GROUP_HELP[entry.group]}</p>}

      {params.length > 0 && (
        <Section
          title={`Query parameters (${params.length})`}
          help={shared ? "Names only: the values aren't shared" : "Extra values sent in the URL after the ?"}
          open
        >
          <KeyValues rows={params} explain={explainParam} />
        </Section>
      )}

      {headers.length > 0 && (
        <Section
          title={`Request headers (${headers.length})`}
          help={shared ? "Only a few harmless ones are shared" : "Details the browser sent along with the request"}
        >
          <KeyValues rows={headers} explain={(k) => HEADER_HELP[k.toLowerCase()]} />
        </Section>
      )}
    </div>
  );
}

const NOT_SHARED = "not shared";

function Action({ onClick, icon: Icon, hint, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-border text-xs text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
    >
      <Icon size={13} /> {children}
      {hint && <kbd className="font-mono text-[10px] text-zinc-600">{hint}</kbd>}
    </button>
  );
}

function Meta({ label, children }) {
  return (
    <div>
      <dt className="text-[11px] text-zinc-500 mb-0.5">{label}</dt>
      <dd className="text-xs text-zinc-200 break-words">{children}</dd>
    </div>
  );
}

function Section({ title, help, open, children }) {
  return (
    <details open={open}>
      <summary className="cursor-pointer select-none text-xs text-zinc-400 hover:text-zinc-200 mb-2">
        {title} <span className="text-zinc-600">· {help}</span>
      </summary>
      {children}
    </details>
  );
}

function KeyValues({ rows, explain }) {
  return (
    <div className="space-y-2 rounded-md border border-border bg-panel p-3">
      {rows.map(([k, v], i) => {
        const help = explain(k);
        return (
          <div key={i} className="font-mono text-[11px]">
            <div className="flex gap-2">
              <span className="text-zinc-500 shrink-0">{k}</span>
              <span className={`break-all ${v === "[redacted]" || v === NOT_SHARED ? "text-amber-300/70 italic" : "text-zinc-300"}`}>{String(v)}</span>
            </div>
            {help && <div className="font-body text-[11px] text-zinc-600">{help}</div>}
          </div>
        );
      })}
    </div>
  );
}
