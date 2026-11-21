import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, ChevronDown, Copy, ExternalLink, ShieldAlert, SquareTerminal, TriangleAlert, X } from "lucide-react";
import { MediaPreview } from "./MediaPreview.jsx";
import { StatusLabel } from "./ResultsList.jsx";
import { GROUP_BY_KEY, brushRows, formatBytes, hostOf, isProblem, nameOf, previewKind, safeHref, toCurl } from "../lib.js";
import { CONSENT_HELP, GROUP_HELP, HEADER_HELP, TYPE_HELP, explainParam, explainStatus } from "../glossary.js";
import { riskyParts, shareableUrl } from "../redact.js";
import { useCopy } from "../hooks/useCopy.js";
import { Button } from "glisse";
import { ResponseTab } from "./response/ResponseTab.jsx";

const NOT_SHARED = "not shared";

// host/…/name: the facts of an address without the signed path or query.
function shortAddress(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return url.slice(0, 40);
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length === 0) return u.host;
    return `${u.host}${parts.length > 1 ? "/…/" : "/"}${nameOf(url)}`;
  } catch {
    return url.slice(0, 40);
  }
}

// Hovering the host or company lights up the matching rows in the list.
const brush = (match) => ({ onMouseEnter: () => brushRows(match), onMouseLeave: () => brushRows(null) });

// shared: this is someone's shared copy. previews/onPreviews: whether media
// may load from its host yet (shared pages ask first).
// scanId and responseCapture (from the server's public config) add a Response tab: only when this deployment has response
// capture switched on (fixture or real mode), for a saved scan of the signed-in owner, never in a shared copy.
export function RequestDetail({ entry, onClose, shared = false, previews = true, onPreviews, titleId, scanId = null, responseCapture = null }) {
  const { copied, copy } = useCopy();
  const [full, setFull] = useState(false);
  const hasResponses = Boolean(responseCapture && scanId && !shared);
  const [tab, setTab] = useState("details");
  const tabs = useRef({});
  const shownTab = hasResponses ? tab : "details";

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
  const host = hostOf(entry.url);
  const risks = shared ? [] : riskyParts(entry.url);
  const redactedUrl = shared ? null : shareableUrl(entry.url);
  const canPreview = Boolean(previewKind(entry));
  useEffect(() => () => brushRows(null), []); // leave nothing lit when the panel closes

  return (
    <div className="space-y-4 sm:space-y-6 text-sm">
      <header className="flex items-start gap-2 -mt-1 sm:mt-0">
        <div className="min-w-0 flex-1 space-y-2">
          <h2 id={titleId} className="font-display text-lg font-semibold tracking-tight text-ink truncate sm:whitespace-normal sm:break-words" title={nameOf(entry.url)}>{nameOf(entry.url)}</h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <span>{group?.label ?? entry.group}</span>
            <span aria-hidden>·</span>
            <StatusLabel entry={entry} />
            <span aria-hidden>·</span>
            <span
              className={`font-mono ${host ? "cursor-default decoration-dotted underline-offset-2 hover:underline" : ""}`}
              title={host ? "Highlight requests to this domain" : undefined}
              {...(host ? brush({ host }) : {})}
            >
              {host || "unavailable"}
            </span>
            {entry.thirdParty && <span className="inline-flex items-center gap-0.5"><ArrowUpRight size={12} aria-hidden />third party</span>}
          </p>
          <p className={`text-xs ${isProblem(entry) ? "text-danger" : "text-muted"}`}>{isProblem(entry) ? explainStatus(entry) : GROUP_HELP[entry.group]}</p>
        </div>
        <Button onClick={onClose} aria-label="Close details" icon={<X size={16} aria-hidden />} className="shrink-0" />
      </header>

      {hasResponses && (
        <div role="tablist" aria-label="Request views" className="flex gap-1 border-b border-border">
          {[["details", "Details"], ["response", "Response"]].map(([key, label]) => (
            <button
              key={key}
              ref={(el) => (tabs.current[key] = el)}
              type="button"
              role="tab"
              id={`req-tab-${key}`}
              aria-selected={shownTab === key}
              aria-controls={`req-panel-${key}`}
              tabIndex={shownTab === key ? 0 : -1}
              onClick={() => setTab(key)}
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
                e.preventDefault();
                const next = e.key === "Home" || e.key === "ArrowLeft" ? "details" : "response";
                setTab(next);
                tabs.current[next]?.focus();
              }}
              className={`min-h-11 fine:min-h-9 px-4 text-sm font-medium transition-colors duration-150 ${
                shownTab === key ? "border-b-2 border-accent text-ink" : "border-b-2 border-transparent text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {hasResponses && shownTab === "response" && (
        <div role="tabpanel" id="req-panel-response" aria-labelledby="req-tab-response">
          <ResponseTab scanId={scanId} entry={entry} mode={responseCapture?.mode} />
        </div>
      )}

      {shownTab === "details" && (
      <div id={hasResponses ? "req-panel-details" : undefined} role={hasResponses ? "tabpanel" : undefined} aria-labelledby={hasResponses ? "req-tab-details" : undefined} className="space-y-4 sm:space-y-6">
      <div role="group" aria-label="Actions" className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 h-11 fine:h-9 px-4 rounded-full border border-border bg-raised text-sm font-medium text-ink transition-colors duration-150 hover:bg-wash/10"
          >
            <ExternalLink size={13} aria-hidden /> Open <kbd className="key-cap">o</kbd>
          </a>
        )}
        <Action onClick={() => copy(entry.url, "url")} icon={copied === "url" ? Check : Copy} hint="c">
          {copied === "url" ? "Copied" : shared ? "Copy URL" : "Copy address"}
        </Action>
        {redactedUrl && (
          <Action onClick={() => copy(redactedUrl, "redacted")} icon={copied === "redacted" ? Check : ShieldAlert}>
            {copied === "redacted" ? "Copied" : "Copy redacted"}
          </Action>
        )}
        {!shared && (
          <Action onClick={() => copy(toCurl(entry), "curl")} icon={copied === "curl" ? Check : SquareTerminal}>
            {copied === "curl" ? "Copied" : "Copy as cURL"}
          </Action>
        )}
      </div>

      {entry.tracker && (
        <div className="text-xs text-ink">
          <div className="font-medium">
            <span
              className="cursor-default decoration-dotted underline-offset-2 hover:underline"
              title="Highlight requests from this company"
              {...brush({ tracker: entry.tracker })}
            >
              {entry.tracker}
            </span>
            {entry.trackerCategory && <span className="font-normal text-muted"> · {entry.trackerCategory}</span>}
          </div>
          {entry.trackerCloaked && (
            <div className="mt-2 inline-flex items-center gap-1 text-danger">
              <TriangleAlert size={12} aria-hidden /> Disguised as the site
            </div>
          )}
          <details className="mt-2 text-muted">
            <summary className="cursor-pointer select-none hover:text-ink min-h-11 fine:min-h-0 flex items-center">What&apos;s this?</summary>
            <p className="mt-2">{CONSENT_HELP}</p>
          </details>
        </div>
      )}

      {canPreview && (
        <Section title="Preview">
          {previews ? (
            <MediaPreview key={entry.url} entry={entry} />
          ) : (
            <div className="rounded-md border border-border bg-raised p-4 text-xs text-muted">
              Previews load from {host || "the site"}, which can see your IP address.{" "}
              <button type="button" onClick={onPreviews} className="text-accent underline underline-offset-2 hover:text-accent-hover">
                Load previews
              </button>
            </div>
          )}
        </Section>
      )}

      <Section title="Address">
        <p className="font-mono text-[13px] text-ink break-all">{shortAddress(entry.url)}</p>
        <button
          type="button"
          onClick={() => setFull((f) => !f)}
          aria-expanded={full}
          className="mt-2 inline-flex items-center gap-1 h-11 fine:h-8 text-xs text-accent hover:text-accent-hover"
        >
          <ChevronDown size={13} aria-hidden className={`transition-transform duration-150 motion-reduce:transition-none ${full ? "rotate-180" : ""}`} />
          {full ? "Hide full address" : "Show full address"}
        </button>
        {full && (
          <div className="mt-2 font-mono text-xs text-ink break-all bg-raised border border-border rounded-md p-3 max-h-32 overflow-y-auto">
            {entry.url}
          </div>
        )}
        {shared && entry.query && <p className="mt-2 text-xs text-muted">The part after the question mark was removed for sharing.</p>}
        {risks.length > 0 && (
          <p role="note" className="mt-4 text-xs leading-relaxed text-muted">
            Copying the full address may share identifiers: {risks.join("; ")}. Copy redacted drops the query and key-like parts.
          </p>
        )}
      </Section>

      <Section title="Request">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
          <Meta label="Method">{entry.method}</Meta>
          <Meta label="Loaded as">{TYPE_HELP[entry.type] ?? entry.type}</Meta>
          <Meta label="Format" missing={!entry.contentType} why="The server did not send a content type.">
            {entry.contentType?.split(";")[0]}
          </Meta>
          <Meta label="Size" missing={entry.size == null}>
            {entry.size == null ? null : formatBytes(entry.size)}
          </Meta>
          {entry.error && <Meta label="Error"><span className="font-mono">{entry.error}</span></Meta>}
        </dl>
      </Section>

      {params.length > 0 && (
        <Fold title={`Parameters (${params.length})`} help={shared ? "values not shared" : null} open>
          <KeyValues rows={params} explain={explainParam} />
        </Fold>
      )}

      {headers.length > 0 && (
        <Fold title={`Headers (${headers.length})`} help={shared ? "only a few are shared" : null}>
          <KeyValues rows={headers} explain={(k) => HEADER_HELP[k.toLowerCase()]} />
        </Fold>
      )}
      </div>
      )}
    </div>
  );
}

const SECTION = "border-t border-border pt-4";
const H3 = "font-display text-sm font-semibold text-ink";

function Section({ title, children }) {
  return (
    <section className={SECTION}>
      <h3 className={`${H3} mb-2`}>{title}</h3>
      {children}
    </section>
  );
}

function Fold({ title, help, open, children }) {
  return (
    <details open={open} className={SECTION}>
      <summary className="cursor-pointer select-none mb-2 min-h-11 fine:min-h-0 flex items-center hover:text-accent">
        <h3 className={H3}>{title}</h3>
        {help && <span className="text-xs font-normal text-muted">&nbsp;· {help}</span>}
      </summary>
      {children}
    </details>
  );
}

function Action({ onClick, icon: Icon, hint, children }) {
  return (
    <Button onClick={onClick} icon={<Icon size={13} aria-hidden />}>
      {children}
      {hint && <kbd className="key-cap">{hint}</kbd>}
    </Button>
  );
}

function Meta({ label, title, note, missing, why, children }) {
  return (
    <div title={missing ? why : title}>
      <dt className="text-xs text-muted mb-0.5">{label}</dt>
      <dd className={`text-xs break-words ${missing ? "text-muted" : "text-ink"}`}>{missing ? "not reported" : children}</dd>
      {(missing ? why : note) && <dd className="mt-0.5 text-xs leading-snug text-muted">{missing ? why : note}</dd>}
    </div>
  );
}

function KeyValues({ rows, explain }) {
  return (
    <div className="space-y-2 rounded-md bg-raised border border-border p-4">
      {rows.map(([k, v], i) => {
        const help = explain(k);
        return (
          <div key={i} className="font-mono text-xs">
            <div className="flex gap-2">
              <span className="text-muted shrink-0" title={help}>
                {k}
              </span>
              <span className={`break-all ${v === "[redacted]" || v === NOT_SHARED ? "text-muted" : "text-ink"}`}>{String(v)}</span>
            </div>
            {help && <div className="mt-0.5 font-body text-xs leading-snug text-muted">{help}</div>}
          </div>
        );
      })}
    </div>
  );
}
