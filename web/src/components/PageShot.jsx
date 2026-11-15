import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

// Wraps anything (usually the screenshot) in a button that opens the
// screenshot full size.
export function PageShot({ src, host, children, className = "" }) {
  const alt = `Screenshot of ${host} as Sluicify loaded it`;
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={`View ${alt} full size`}
          className={`block w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${className}`}
        >
          {children ?? <img src={src} alt={alt} className="block w-full" />}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-3 sm:inset-8 z-50 flex items-center justify-center focus:outline-none">
          <Dialog.Title className="sr-only">Screenshot of {host}</Dialog.Title>
          <img src={src} alt={alt} className="max-h-full max-w-full rounded-lg border border-edge" />
          <Dialog.Close
            aria-label="Close screenshot"
            className="absolute right-0 top-0 rounded-md bg-win border border-edge p-2 text-zinc-300 hover:text-zinc-100"
          >
            <X size={16} />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
