import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { ImageOff, X } from "lucide-react";

// Wraps anything (usually the screenshot) in a button that opens the
// screenshot full size.
// imgClassName styles the inline image; if it fails to load, a same-size panel says so.
export function PageShot({ src, host, children, className = "", imgClassName = "block w-full" }) {
  const alt = `Screenshot of ${host} as Sluicify loaded it`;
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <div role="note" className={`flex min-h-48 w-full flex-col items-center justify-center gap-2 rounded-md border border-border bg-raised p-4 text-center text-sm text-muted sm:min-h-64 ${className}`}>
        <ImageOff size={20} aria-hidden className="text-faint" />
        Page capture not available
      </div>
    );
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={`View ${alt} full size`}
          className={`block w-full rounded-md ${className}`}
        >
          {children ?? <img src={src} alt={alt} onError={() => setFailed(true)} className={imgClassName} />}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-3 sm:inset-8 z-50 flex items-center justify-center focus:outline-none">
          <Dialog.Title className="sr-only">Screenshot of {host}</Dialog.Title>
          <img src={src} alt={alt} className="max-h-full max-w-full rounded-lg border border-border" />
          <Dialog.Close
            aria-label="Close screenshot"
            className="absolute right-0 top-0 rounded-md border border-border bg-surface p-2 text-muted hover:text-ink"
          >
            <X size={16} />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
