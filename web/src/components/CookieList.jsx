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
            <li key={`${c.domain}${c.path}${c.name}${i}`} className="px-4 py-2.5">
              <div className="flex items-center gap-2">
                {c.thirdParty && <span title="Set by a different domain from the page you scanned" className="shrink-0 inline-flex items-center gap-0.5 text-[11px] text-muted"><ArrowUpRight size={11} aria-hidden /><span className="sr-only">Third party</span><span aria-hidden>3rd party</span></span>}
                <span className="font-mono text-sm font-medium text-ink truncate">{c.name}</span>
                <span className="ml-auto shrink-0 text-xs text-muted">{cookieLifetime(c.expires, scannedAt)}</span>
              </div>
              <div className="font-mono text-xs text-muted truncate">
                {c.domain}
                {c.httpOnly && <span className="font-body text-faint"> · hidden from page scripts</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {cookies.length > SHOW_FIRST && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-2 mx-4 h-10 sm:h-8 text-xs text-muted hover:text-ink">
          {all ? "Show fewer" : `Show all ${cookies.length}`}
        </button>
      )}
    </section>
  );
}
