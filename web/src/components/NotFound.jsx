import { useEffect } from "react";

export function NotFound() {
  useEffect(() => {
    document.title = "Page not found · Sluicify";
  }, []);
  return (
    <div className="flex-1 px-4 py-16 sm:py-24 max-w-[720px] w-full mx-auto space-y-4">
      <h1 className="font-display text-[40px] font-semibold leading-none tracking-[-0.04em] text-ink">Page not found</h1>
      <p className="text-[15px] text-muted">There is nothing at this address. A link may be old or mistyped.</p>
      <a href="/" className="btn-primary">
        Go to the start
      </a>
    </div>
  );
}
