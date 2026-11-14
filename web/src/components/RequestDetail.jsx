export function RequestDetail({ entry }) {
  if (!entry) {
    return (
      <div className="h-full flex items-center justify-center text-zinc-600 text-sm font-body">
        Select a request
      </div>
    );
  }

  return (
    <div className="space-y-5 text-sm">
      <div>
        <div className="font-display text-xs text-zinc-500 mb-1">URL</div>
        <div className="font-mono text-xs text-zinc-200 break-all">
          {entry.url}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div>
          <div className="font-display text-xs text-zinc-500 mb-1">Method</div>
          <div className="font-mono text-zinc-200">{entry.method}</div>
        </div>
        <div>
          <div className="font-display text-xs text-zinc-500 mb-1">Status</div>
          <div className="font-mono text-zinc-200">{entry.status ?? "—"}</div>
        </div>
        <div>
          <div className="font-display text-xs text-zinc-500 mb-1">Type</div>
          <div className="font-mono text-zinc-200">{entry.type}</div>
        </div>
      </div>

      {entry.contentType && (
        <div>
          <div className="font-display text-xs text-zinc-500 mb-1">
            Content-Type
          </div>
          <div className="font-mono text-xs text-zinc-300">
            {entry.contentType}
          </div>
        </div>
      )}

      {entry.headers && Object.keys(entry.headers).length > 0 && (
        <div>
          <div className="font-display text-xs text-zinc-500 mb-2">Headers</div>
          <div className="space-y-1 max-h-64 overflow-y-auto">
            {Object.entries(entry.headers).map(([k, v]) => (
              <div key={k} className="font-mono text-[11px] flex gap-2">
                <span className="text-zinc-500 shrink-0">{k}:</span>
                <span className="text-zinc-300 break-all">{String(v)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
