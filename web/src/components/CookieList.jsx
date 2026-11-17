import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { cookieLifetime } from "../glossary.js";

const SHOW_FIRST = 40;

// Cookies the page set (names and domains only; values never reach the browser).
export function CookieList({ cookies, scannedAt }) {
  const [all, setAll] = useState(false);
  const shown = all ? cookies : cookies.slice(0, SHOW_FIRST);

  return (
    <section>
      {cookies.length > 0 && (
        <ul className="divide-y divide-border/60">
          {shown.map((c, i) => (
            <li key={`${c.domain}${c.path}${c.name}${i}`} className="flex min-h-11 items-center gap-4 px-4 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[13px] font-medium text-ink" title={c.name}>{c.name}</div>
                <div className="flex flex-wrap items-center gap-x-2 font-mono text-[13px] text-muted">
                  <span className="min-w-0 break-all">{c.domain}</span>
                  {c.thirdParty && (
                    <span title="Set by a different domain from the page you scanned" className="inline-flex shrink-0 items-center gap-0.5 font-body text-xs">
                      <ArrowUpRight size={12} aria-hidden />
                      <span className="sr-only">Third party</span>
                      <span aria-hidden className="hidden xl:inline">3rd party</span>
                    </span>
                  )}
                  {c.httpOnly && <span className="shrink-0 font-body text-xs text-faint">· hidden from page scripts</span>}
                </div>
              </div>
              <span className="shrink-0 text-xs text-muted">{cookieLifetime(c.expires, scannedAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {cookies.length > SHOW_FIRST && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mx-4 my-2 h-11 px-2 text-xs text-muted hover:text-ink sm:h-8">
          {all ? "Show fewer" : `Show all ${cookies.length}`}
        </button>
      )}
    </section>
  );
}
