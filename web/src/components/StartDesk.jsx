import { ChevronDown } from "lucide-react";
import { UrlForm } from "./UrlForm.jsx";
import { hostOf, normalizeUrl, relativeAgo, trimUrl } from "../lib.js";

// Three short facts about a scan, each with its detail folded away. Every claim is in the About and Privacy pages.
const FACTS = [
  ["Captured data", "Request details", "The address, type, size and status of every request the page makes, and which ones go to other companies."],
  ["Privacy protections", "Sensitive values hidden", "Cookie values, login headers and common token parameters are hidden. Scans you make signed out are not stored on our server."],
  ["Scan limits", "One visit, results vary", "Our server visits the page once. Ads and trackers change by visit and country, and the grade is not a security audit."],
];

const link = "text-accent underline underline-offset-2 hover:text-accent-hover";
const quiet = "inline-flex min-h-11 items-center text-sm text-muted hover:text-ink";
const rowButton = "flex min-h-12 w-full items-center gap-3 px-1 py-2 text-left transition-colors duration-150 hover:bg-wash/5";

// saved: the account's recent scans ({ id, url, name, capturedAt }), null while loading. device: scans kept on this
// browser only (never uploaded); signed out, that is the only history there is.
export function StartDesk({ urlRef, input, setInput, onScan, onOpen, onSample, signedIn, saved, device, onClearDevice, optIn = null }) {
  const willScan = normalizeUrl(input);
  const recent = (saved ?? []).slice(0, 3);
  return (
    <div className="flex-1">
      <style>{`@keyframes start-rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes start-fade{from{opacity:0}to{opacity:1}}
.start-rise{animation:start-rise 250ms cubic-bezier(.2,0,0,1) both}
@media (prefers-reduced-motion:reduce){.start-rise{animation-name:start-fade}}`}</style>

      <div className="start-rise mx-auto max-w-3xl px-4 pb-10 pt-12 sm:px-6 sm:pt-20">
        <section className="text-center" aria-labelledby="hero">
          <h1 id="hero" className="font-display text-[34px] font-semibold leading-[1.05] tracking-[-0.04em] text-ink [text-wrap:balance] sm:text-[52px] sm:tracking-[-0.05em]">
            See who a website connects to.
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-muted [text-wrap:balance] sm:text-base">
            Explore requests, third-party companies, and tracking signals.
          </p>
          <div className="mx-auto mt-8 max-w-xl">
            <UrlForm ref={urlRef} big value={input} onChange={setInput} onSubmit={onScan} label="Scan website">
              {optIn}
            </UrlForm>
            {/* One line, always reserved so nothing shifts while typing. */}
            <p className="mt-2 min-h-5 truncate text-left text-xs text-faint">
              {willScan && (
                <>
                  Will scan <span className="font-mono text-muted">{willScan}</span>
                </>
              )}
            </p>
            <a
              href="/?sample=1"
              onClick={(e) => {
                e.preventDefault();
                onSample();
              }}
              className={`mt-1 ${quiet} underline underline-offset-2`}
            >
              Explore a sample report
            </a>
          </div>
        </section>

        {/* What is actually here for this visitor: history is shown only where it exists. */}
        {!signedIn && (
          <p className="mx-auto mt-10 max-w-xl text-center text-sm text-muted">
            Sluicify opens the site once in a real browser and lists every request it makes. No account needed; scans you make signed out stay on this device.
          </p>
        )}

        {signedIn && saved !== null && (
          <section className="mt-10" aria-labelledby="recent-scans">
            <div className="flex items-center justify-between border-b border-border pb-1">
              <h2 id="recent-scans" className="font-display text-base font-semibold text-ink">
                Recent scans
              </h2>
              {recent.length > 0 && (
                <a href="/history" className={quiet}>
                  All saved scans
                </a>
              )}
            </div>
            {recent.length === 0 ? (
              <p className="py-3 text-sm text-muted">No saved scans yet. Scans you make while signed in are saved here.</p>
            ) : (
              <ul>
                {recent.map((r) => (
                  <li key={r.id} className="border-b border-border">
                    <button type="button" onClick={() => onOpen(r.id)} title={r.url} className={rowButton}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium text-ink">{r.name ?? (hostOf(r.url).replace(/^www\./, "") || r.url)}</span>
                        <span className="block truncate font-mono text-xs text-muted">{trimUrl(r.url)}</span>
                      </span>
                      <span className="shrink-0 text-xs text-faint">{relativeAgo(r.capturedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {device.length > 0 && (
          <section className="mt-6" aria-labelledby="device-scans">
            <div className="flex items-center justify-between border-b border-border pb-1">
              <h2 id="device-scans" className="font-display text-base font-semibold text-ink">
                {signedIn ? "On this device only" : "Recent on this device"}
              </h2>
              <button type="button" onClick={onClearDevice} className={quiet}>
                {signedIn ? "Forget these" : "Clear"}
              </button>
            </div>
            <ul>
              {device.slice(0, 3).map((h) => (
                <li key={h.url} className="border-b border-border">
                  <button
                    type="button"
                    onClick={() => (signedIn ? onScan(h.url) : onOpen(h.url))}
                    title={signedIn ? `Scan ${h.url} into your account` : `Open ${h.url}`}
                    className={rowButton}
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{hostOf(h.url) || h.url}</span>
                    <span className="shrink-0 text-xs text-faint">{relativeAgo(h.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-10" aria-label="What a scan does">
          <ul className="grid gap-3 sm:grid-cols-3">
            {FACTS.map(([label, value, detail]) => (
              <li key={label}>
                <details className="group h-full rounded-xl border border-border bg-surface">
                  <summary className="flex min-h-11 cursor-pointer list-none flex-col gap-0.5 rounded-xl px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                    <span className="flex items-center justify-between gap-2 font-mono text-xs text-faint">
                      {label}
                      <ChevronDown size={14} aria-hidden className="transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                    </span>
                    <span className="font-display text-[15px] font-medium text-ink">{value}</span>
                  </summary>
                  <p className="px-4 pb-4 text-sm leading-relaxed text-muted">{detail}</p>
                </details>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-center text-xs text-muted">
            One server-side visit, not a security audit. Using Sluicify means agreeing to the{" "}
            <a href="/acceptable-use" className={link}>
              acceptable use
            </a>{" "}
            terms.
          </p>
        </section>
      </div>
    </div>
  );
}
