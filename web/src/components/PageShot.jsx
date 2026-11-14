import * as Dialog from "@radix-ui/react-dialog";
import { Maximize2, X } from "lucide-react";

// What the page looked like when Sluicify loaded it. Click to see it full size.
export function PageShot({ src, host, consentTool }) {
  const alt = `Screenshot of ${host} as Sluicify loaded it`;
  return (
    <Dialog.Root>
      <figure>
        <Dialog.Trigger asChild>
          <button
            type="button"
            className="group relative block w-full overflow-hidden rounded-md border border-border hover:border-zinc-600 focus:outline-none focus-visible:border-cyan-300"
          >
            <img src={src} alt={alt} className="w-full aspect-video object-cover object-top" />
            <span className="absolute right-2 top-2 rounded bg-black/60 p-1 text-zinc-300 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <Maximize2 size={13} aria-hidden />
            </span>
          </button>
        </Dialog.Trigger>
        <figcaption className="mt-1.5 text-[11px] text-zinc-600">
          What the page looked like to Sluicify.
          {consentTool && " If a cookie banner is showing, that's because Sluicify never answers it."}
        </figcaption>
      </figure>

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-3 sm:inset-8 z-50 flex items-center justify-center focus:outline-none"
        >
          <Dialog.Title className="sr-only">Screenshot of {host}</Dialog.Title>
          <img src={src} alt={alt} className="max-h-full max-w-full rounded-md border border-border" />
          <Dialog.Close
            aria-label="Close screenshot"
            className="absolute right-0 top-0 rounded-md bg-panel border border-border p-2 text-zinc-300 hover:text-zinc-100"
          >
            <X size={16} />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
