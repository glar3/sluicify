import { useState } from "react";
import { cookieLifetime } from "../glossary.js";

const SHOW_FIRST = 40;

// Cookies the page set (names and domains only; values never reach the browser).
export function CookieList({ cookies, scannedAt }) {
  const [all, setAll] = useState(false);
  const shown = all ? cookies : cookies.slice(0, SHOW_FIRST);

  return (
    <section>
      {cookies.length > 0 && (
        <ul className="divide-y divide-border">
          {shown.map((c, i) => (
            <li key={`${c.domain}${c.path}${c.name}${i}`} className="px-3 py-2">
              <div className="flex items-center gap-2">
                {c.thirdParty && <span className="size-1.5 rounded-full bg-amber-300/70 shrink-0" aria-label="Third party" />}
                <span className="font-mono text-xs text-zinc-200 truncate">{c.name}</span>
                <span className="ml-auto shrink-0 text-[11px] text-zinc-500">{cookieLifetime(c.expires, scannedAt)}</span>
              </div>
              <div className="font-mono text-[11px] text-zinc-500 truncate">
                {c.domain}
                {c.httpOnly && <span className="font-body text-zinc-600"> · hidden from page scripts</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {cookies.length > SHOW_FIRST && (
        <button type="button" onClick={() => setAll((a) => !a)} className="mt-2 text-[11px] text-zinc-400 hover:text-zinc-200">
          {all ? "Show fewer" : `Show all ${cookies.length}`}
        </button>
      )}
    </section>
  );
}
