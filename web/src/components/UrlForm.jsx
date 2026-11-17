import { forwardRef } from "react";
import { Loader2 } from "lucide-react";

// The one control that matters. `big` is the start page version (56px).
export const UrlForm = forwardRef(function UrlForm({ value, onChange, onSubmit, loading, big = false, label = "Scan" }, ref) {
  function handleSubmit(e) {
    e.preventDefault();
    if (value.trim()) onSubmit(value);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`flex items-center w-full border border-strong bg-surface rounded-lg transition-[border-color,box-shadow] duration-[175ms] ease-sluice
        focus-within:border-accent focus-within:shadow-[0_2px_8px_-2px_rgb(var(--c-accent)/0.35)]
        focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus
        ${big ? "h-14 pl-4 pr-1.5 gap-3" : "h-12 sm:h-10 pl-3.5 pr-0.5 sm:pr-1 gap-2"}`}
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
          className={`w-full bg-transparent font-mono text-ink placeholder:text-faint focus:outline-none disabled:opacity-50
            ${big ? "text-base sm:text-lg" : "text-sm"}`}
        />
      </label>
      <button
        type="submit"
        disabled={loading || !value.trim()}
        className={`btn-primary shrink-0 ${big ? "h-11 px-5" : "h-11 sm:h-8 px-3.5 text-[13px]"}`}
      >
        {loading && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />}
        {loading ? "Looking" : label}
      </button>
    </form>
  );
});
