import { forwardRef } from "react";
import { Loader2 } from "lucide-react";

// The one control that matters. `big` is the start page version.
export const UrlForm = forwardRef(function UrlForm({ value, onChange, onSubmit, loading, big = false, label = "Scan" }, ref) {
  function handleSubmit(e) {
    e.preventDefault();
    if (value.trim()) onSubmit(value);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`flex items-center w-full border border-edge bg-[#0d0d11] focus-within:border-zinc-500
        ${big ? "h-16 rounded-2xl pl-5 pr-2 gap-3" : "h-10 rounded-lg pl-3.5 pr-1 gap-2"}`}
    >
      <label className="flex-1 min-w-0">
        <span className="sr-only">Website address</span>
        <input
          ref={ref}
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="cnn.com"
          disabled={loading}
          className={`w-full bg-transparent font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:opacity-50
            ${big ? "text-lg" : "text-sm"}`}
        />
      </label>
      <button
        type="submit"
        disabled={loading || !value.trim()}
        className={`shrink-0 inline-flex items-center gap-2 rounded-xl bg-cyan-200 text-[#062a30] font-display font-bold
          hover:bg-cyan-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors
          ${big ? "h-12 px-6 text-base" : "h-8 px-3.5 text-[13px] rounded-md"}`}
      >
        {loading && <Loader2 size={14} className="animate-spin" />}
        {loading ? "Looking" : label}
      </button>
    </form>
  );
});
