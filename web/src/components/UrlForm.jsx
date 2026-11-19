import { forwardRef, useId } from "react";
import { Button, Input } from "glisse";
import { Loader2 } from "lucide-react";

// The one control that matters. `big` is the start page version, with a visible label above the field.
export const UrlForm = forwardRef(function UrlForm({ value, onChange, onSubmit, loading, big = false, label = "Scan", children = null }, ref) {
  const id = useId();
  function handleSubmit(e) {
    e.preventDefault();
    if (value.trim()) onSubmit(value);
  }

  return (
    <form onSubmit={handleSubmit} className="w-full">
      {big && (
        <label htmlFor={id} className="mb-2 block text-left text-sm font-medium text-ink">
          Website address
        </label>
      )}
      <div className={`flex w-full gap-2 ${big ? "flex-col sm:flex-row sm:items-center" : "items-center"}`}>
        <Input
          ref={ref}
          id={id}
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          aria-label={big ? undefined : "Website address"}
          value={value}
          onValueChange={onChange}
          placeholder="example.com"
          disabled={loading}
          className={`min-w-0 flex-1 font-mono ${big ? "text-base sm:text-lg" : "text-sm"}`}
          style={{ maxWidth: "none" }}
        />
        <Button type="submit" variant="filled" disabled={loading || !value.trim()} className="shrink-0">
          {loading && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden />}
          {loading ? "Looking" : label}
        </Button>
      </div>
      {children}
    </form>
  );
});
