import { GradeTile } from "./GradeSticker.jsx";
import { UrlForm } from "./UrlForm.jsx";
import { hostOf, normalizeUrl, timeAgo } from "../lib.js";

const EXAMPLES = ["cnn.com", "bbc.com", "wikipedia.org"];

// What a scan records and what it doesn't. Facts from the About and Privacy pages.
const TRUST = [
  ["What we capture", "The address, type, size and status of every request. Cookie values, login headers and common token parameters are hidden."],
  ["What we never do", "Click cookie banners, store signed-out scans on our server, keep media files (a video thumbnail lasts only as long as the result is on your screen) or ask for logins."],
  ["What we can't tell", "One visit from our server. Ads and trackers change by visit and country, and the grade is not a security audit."],
];

// Sample rows for the fragment panel. Decorative, and captioned as a sample.
const SAMPLE = [
  ["example.com/", "document", "200", false],
  ["cdn.example.net/app.js", "script", "200", true],
  ["ads.example.org/pixel.gif", "image", "200", true],
];

const link = "text-accent underline underline-offset-2 hover:text-accent-hover";

// history: recent cards ({ key, url, at, total, grade, trackers, thumb }); key is a
// scan id when signed in, else the URL. onClearHistory is null when signed in
// (manage saved scans on /history). deviceOnly: signed-out scans still kept on
// this device, which are never uploaded into the account.
export function StartDesk({ urlRef, input, setInput, onScan, onOpen, onSample, signedIn, history, onClearHistory, deviceOnly = [], onForgetDevice }) {
  const recent = history.slice(0, 4);
  const willScan = normalizeUrl(input);
  return (
    <div className="flex-1">
      <style>{`@keyframes start-rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes start-fade{from{opacity:0}to{opacity:1}}
.start-rise{animation:start-rise 250ms cubic-bezier(.2,0,0,1) both}
@media (prefers-reduced-motion:reduce){.start-rise{animation-name:start-fade}}`}</style>

      <div className="start-rise mx-auto grid max-w-6xl gap-12 px-4 py-12 sm:px-6 lg:grid-cols-[minmax(0,640px)_minmax(0,1fr)] lg:gap-12 lg:py-24">
        <div className="min-w-0">
          <h1 className="font-display text-[40px] font-semibold leading-none tracking-[-0.04em] text-ink sm:text-[56px] sm:tracking-[-0.05em]">
            Give me a link.
            <span className="block text-faint [text-wrap:balance]">I&apos;ll find who&apos;s watching.</span>
          </h1>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-muted [text-wrap:balance]">
            Sluicify opens the page in a real browser, records every request and grades the tracking.
          </p>

          <div className="mt-6">
            <UrlForm ref={urlRef} big value={input} onChange={setInput} onSubmit={onScan} label="Go look" />
          </div>
          {/* One line, always reserved: what the field will scan while typing, else the no-account note. */}
          <p className="mt-2 min-h-5 truncate text-xs text-faint">
            {willScan ? (
              <>
                Will scan <span className="font-mono text-muted">{willScan}</span>
              </>
            ) : signedIn ? null : (
              "No account needed. Signed-out scans stay on this device."
            )}
          </p>
          <p className="flex flex-wrap items-center font-mono text-xs text-faint">
            Try
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => onScan(ex)}
                className="inline-flex min-h-11 items-center rounded-sm px-2 text-muted underline underline-offset-2 hover:text-ink"
              >
                {ex}
              </button>
            ))}
          </p>
          <p className="text-sm text-muted">
            or{" "}
            <a
              href="/?sample=1"
              onClick={(e) => {
                e.preventDefault();
                onSample();
              }}
              className={`inline-flex min-h-11 items-center ${link}`}
            >
              See a sample report
            </a>
            <span className="block text-xs text-faint">A made-up site, so it costs no scan.</span>
          </p>

          {recent.length > 0 && (
            <section className="mt-6" aria-labelledby="recent-scans">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <h2 id="recent-scans" className="font-mono text-xs uppercase tracking-wider text-faint">
                  Recent scans
                </h2>
                {onClearHistory ? (
                  <button type="button" onClick={onClearHistory} className="inline-flex min-h-11 items-center text-xs text-muted hover:text-ink">
                    Clear recent scans
                  </button>
                ) : (
                  <a href="/history" className="inline-flex min-h-11 items-center text-xs text-muted hover:text-ink">
                    All saved scans
                  </a>
                )}
              </div>
              <ul>
                {recent.map((h) => (
                  <li key={h.key ?? h.url} className="border-b border-border">
                    <button
                      type="button"
                      onClick={() => onOpen(h.key ?? h.url)}
                      title={`Open ${h.url}`}
                      className="flex min-h-12 w-full items-center gap-3 px-1 py-2 text-left transition-colors duration-150 hover:bg-wash/5"
                    >
                      <GradeTile grade={h.grade} size="size-8 text-sm font-medium" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-mono text-[13px] text-ink">{hostOf(h.url) || h.url}</span>
                        <span className="block font-mono text-xs tabular-nums text-faint">
                          {h.total} requests
                          {typeof h.trackers === "number" && ` · ${h.trackers} trackers`}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-faint">{timeAgo(new Date(h.at).toISOString())}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {deviceOnly.length > 0 && (
            <p className="mt-6 text-xs text-muted">
              On this device:{" "}
              {deviceOnly.slice(0, 4).map((h) => (
                <button
                  key={h.url}
                  type="button"
                  onClick={() => onScan(h.url)}
                  title={`Scan ${h.url} into your account`}
                  className="mx-1 inline-flex min-h-11 items-center font-mono text-ink underline underline-offset-2 hover:text-accent"
                >
                  {hostOf(h.url) || h.url}
                </button>
              ))}
              <button type="button" onClick={onForgetDevice} className="ml-2 inline-flex min-h-11 items-center hover:text-ink">
                Forget these
              </button>
            </p>
          )}
        </div>

        {/* Real UI fragment: request rows and a grade tile. Decorative, cropped by the container edge. */}
        <div aria-hidden="true" className="hidden lg:block lg:-mr-6 lg:pt-24 xl:-mr-16">
          <figure>
            <div className="win rounded-r-none border-r-0 shadow-[0_8px_24px_-4px_rgb(16_23_25/0.14),0_1px_2px_rgb(16_23_25/0.1)] [:root:not([data-theme=light])_&]:shadow-none">
              <div className="win-bar">
                <span className="truncate">example.com</span>
                <GradeTile grade="C" size="size-6 text-xs font-medium" className="ml-auto" />
              </div>
              <ul>
                {SAMPLE.map(([name, type, status, third]) => (
                  <li key={name} className="flex h-11 items-center gap-4 border-b border-border px-3 font-mono text-[13px] last:border-b-0">
                    <span className="min-w-0 flex-1 truncate text-ink">{name}</span>
                    <span className="w-16 text-faint">{type}</span>
                    <span className="w-10 text-success">{status}</span>
                    <span className="w-20 text-right text-xs text-faint">{third ? "other site" : "same site"}</span>
                  </li>
                ))}
              </ul>
            </div>
            <figcaption className="mt-2 text-xs text-faint">Sample report, not a real scan.</figcaption>
          </figure>
        </div>
      </div>

      <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 lg:pb-24" aria-labelledby="trust">
        <h2 id="trust" className="border-b border-border pb-2 font-mono text-xs uppercase tracking-wider text-faint">
          What a scan does
        </h2>
        <dl>
          {TRUST.map(([label, text]) => (
            <div key={label} className="grid gap-1 border-b border-border py-4 md:grid-cols-[220px_minmax(0,1fr)] md:gap-6">
              <dt className="font-display text-base font-medium text-ink">{label}</dt>
              <dd className="max-w-2xl text-[15px] leading-relaxed text-muted">{text}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-muted">
          Using Sluicify means agreeing to the{" "}
          <a href="/acceptable-use" className={link}>
            acceptable use
          </a>{" "}
          terms.
        </p>
      </section>
    </div>
  );
}
