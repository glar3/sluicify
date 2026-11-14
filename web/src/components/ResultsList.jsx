const GROUP_ORDER = [
  "media",
  "api",
  "tracker",
  "script",
  "image",
  "page",
  "other",
];
const GROUP_LABELS = {
  media: "Media",
  api: "API",
  tracker: "Trackers",
  script: "Scripts",
  image: "Images",
  page: "Page",
  other: "Other",
};

export function ResultsList({ groups, activeUrl, onSelect }) {
  return (
    <div className="space-y-4">
      {GROUP_ORDER.map((key) => {
        const items = groups[key] ?? [];
        if (items.length === 0) return null;
        return (
          <section key={key}>
            <header className="flex items-center gap-2 mb-2">
              <h3 className="font-display text-sm font-semibold text-zinc-200">
                {GROUP_LABELS[key]}
              </h3>
              <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                {items.length}
              </span>
            </header>
            <ul className="space-y-0.5">
              {items.map((entry, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => onSelect(entry)}
                    className={`w-full text-left px-3 py-2 rounded-md text-xs font-mono truncate
                      border border-transparent hover:border-[#1c1c22] hover:bg-[#0c0c0e]
                      ${activeUrl === entry.url ? "bg-[#0c0c0e] border-[#1c1c22] text-zinc-100" : "text-zinc-400"}`}
                  >
                    <span className="text-zinc-600 mr-2">{entry.method}</span>
                    {entry.url}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
