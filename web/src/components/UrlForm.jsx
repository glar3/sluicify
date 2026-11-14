import { forwardRef } from "react";
import { Loader2, ScanSearch } from "lucide-react";

export const UrlForm = forwardRef(function UrlForm({ value, onChange, onSubmit, loading }, ref) {
  function handleSubmit(e) {
    e.preventDefault();
    if (value.trim()) onSubmit(value);
  }

  return (
    <form onSubmit={handleSubmit} className="flex gap-2 w-full">
      <label className="flex-1 min-w-0">
        <span className="sr-only">Website URL</span>
        <input
          ref={ref}
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="example.com"
          disabled={loading}
          className="w-full h-11 px-4 bg-panel border border-border rounded-md font-mono text-sm text-zinc-100
                     placeholder:text-zinc-600 focus:outline-none focus:border-zinc-500 disabled:opacity-50"
        />
      </label>
      <button
        type="submit"
        disabled={loading || !value.trim()}
        className="shrink-0 inline-flex items-center gap-2 h-11 px-5 rounded-md bg-zinc-100 text-canvas font-display font-semibold text-sm
                   hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        {loading ? <Loader2 size={15} className="animate-spin" /> : <ScanSearch size={15} />}
        {loading ? "Scanning" : "Scan"}
      </button>
    </form>
  );
});
