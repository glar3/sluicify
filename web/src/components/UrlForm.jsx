import { forwardRef } from "react";
import { Button, Input } from "glisse";
import { Loader2 } from "lucide-react";

// The one control that matters. `big` is the start page version.
export const UrlForm = forwardRef(function UrlForm({ value, onChange, onSubmit, loading, big = false, label = "Scan" }, ref) {
  function handleSubmit(e) {
    e.preventDefault();
    if (value.trim()) onSubmit(value);
  }

  return (
    <form onSubmit={handleSubmit} className="flex items-center w-full gap-2">
      <Input
        ref={ref}
        type="text"
        inputMode="url"
        autoComplete="url"
        spellCheck={false}
        aria-label="Website address"
        value={value}
        onValueChange={onChange}
        placeholder="cnn.com"
        disabled={loading}
        className={`flex-1 min-w-0 font-mono ${big ? "text-base sm:text-lg" : "text-sm"}`}
        style={{ maxWidth: "none" }}
      />
      <Button type="submit" variant="filled" disabled={loading || !value.trim()} className="shrink-0">
        {loading && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden />}
        {loading ? "Looking" : label}
      </Button>
    </form>
  );
});
