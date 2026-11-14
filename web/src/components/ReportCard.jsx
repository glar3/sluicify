import { useState } from "react";
import { ChevronDown, CircleCheck, CircleMinus, CircleAlert } from "lucide-react";
import { CONSENT_HELP } from "../glossary.js";

const GRADE_STYLE = {
  A: "text-emerald-300 bg-emerald-400/10 ring-emerald-400/30",
  B: "text-teal-200 bg-teal-400/10 ring-teal-400/30",
  C: "text-amber-200 bg-amber-400/10 ring-amber-400/30",
  D: "text-orange-300 bg-orange-400/10 ring-orange-400/30",
  F: "text-rose-300 bg-rose-400/10 ring-rose-400/30",
};

const TONE = {
  good: { icon: CircleCheck, cls: "text-emerald-300/90" },
  bad: { icon: CircleAlert, cls: "text-rose-300/90" },
  neutral: { icon: CircleMinus, cls: "text-zinc-400" },
};

// The verdict at the top of a scan: grade, what it means, and why.
// Each reason is a button that filters the list to show the evidence.
export function ReportCard({ report, onReason }) {
  const [open, setOpen] = useState(false);

  return (
    <section aria-label="Report card" className="border-b border-border px-4 py-3">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
        <div className="flex items-center gap-3 shrink-0">
          <div
            className={`size-14 rounded-xl ring-1 flex items-center justify-center font-display text-3xl font-semibold ${GRADE_STYLE[report.grade]}`}
            aria-label={`Grade ${report.grade}`}
          >
            {report.grade}
          </div>
          <div>
            <div className="font-display text-base text-zinc-100">{report.label}</div>
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-300"
            >
              {report.score}/100 · How is this graded?
              <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
          </div>
        </div>

        <ul className="flex gap-1.5 overflow-x-auto -mx-4 px-4 pb-0.5 sm:mx-0 sm:px-0 sm:ml-2 sm:flex-wrap sm:overflow-visible">
          {report.reasons.map((r) => {
            const { icon: Icon, cls } = TONE[r.tone] ?? TONE.neutral;
            return (
              <li key={r.key} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onReason(r.key)}
                  title="Show these requests"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-border bg-panel text-xs text-zinc-300 hover:border-zinc-600 hover:text-zinc-100 whitespace-nowrap"
                >
                  <Icon size={13} className={`shrink-0 ${cls}`} aria-hidden />
                  {r.text}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {open && (
        <div className="mt-3 rounded-md border border-border bg-panel p-3 text-xs max-w-xl">
          <p className="text-zinc-400 mb-2">
            Every page starts at 100 and loses points for what it sends your visit to. Here's where this one lost
            them:
          </p>
          <dl className="space-y-1.5">
            {report.breakdown.map((b) => (
              <div key={b.key} className="flex gap-3">
                <dt className={`w-10 shrink-0 text-right font-mono tabular-nums ${b.points ? "text-rose-300" : "text-zinc-600"}`}>
                  {b.points || "0"}
                </dt>
                <dd>
                  <span className="text-zinc-200">{b.label}</span>
                  <span className="text-zinc-600"> · {b.rule}</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-zinc-600 mt-2">A 90+ · B 75+ · C 60+ · D 40+ · F below 40</p>
          <p className="text-zinc-400 mt-3 pt-3 border-t border-border">
            <span className="text-zinc-200">Why &quot;before you agreed&quot;?</span> {CONSENT_HELP}{" "}
            {report.consent?.tool
              ? `Cookie banner on this page: ${report.consent.tool}.`
              : "We didn't recognise a cookie banner on this page."}
          </p>
        </div>
      )}
    </section>
  );
}
