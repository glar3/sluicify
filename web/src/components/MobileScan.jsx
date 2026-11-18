import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "glisse";
import { Search } from "lucide-react";
import { useMediaQuery } from "../hooks/useMediaQuery.js";

// Phones: the header has no address field. A bottom-centred Scan button opens a short sheet with
// the field instead, kept above the on-screen keyboard (visualViewport) and the home indicator
// (safe-area inset). The sheet's field only exists while it is open, so the page never has two.
// children: the address form. busy: a scan has started, so the sheet is done.
export function MobileScan({ busy, children }) {
  const phone = useMediaQuery("(max-width: 639px)");
  const [open, setOpen] = useState(false);
  const sheet = useRef(null);

  // A scan has started, or the window grew past phone width: the sheet is done, and stays
  // closed afterwards (state adjusted while rendering, not in an effect).
  if (open && (busy || !phone)) setOpen(false);
  const wanted = open;

  // Lift the sheet by however much the keyboard covers.
  useEffect(() => {
    if (!wanted) return undefined;
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const lift = () => {
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      sheet.current?.style.setProperty("--kb", `${Math.round(covered)}px`);
    };
    lift();
    vv.addEventListener("resize", lift);
    vv.addEventListener("scroll", lift);
    return () => {
      vv.removeEventListener("resize", lift);
      vv.removeEventListener("scroll", lift);
    };
  }, [wanted]);

  if (!phone) return null;
  return (
    <Dialog.Root open={wanted} onOpenChange={setOpen}>
      {/* Kept mounted (just hidden) while the sheet is open, so focus returns to it on close. */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center ${wanted ? "invisible" : ""}`}
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}
      >
        <Dialog.Trigger asChild>
          <Button variant="filled" className="pointer-events-auto" data-tour="url-form" icon={<Search size={16} aria-hidden />}>
            Scan
          </Button>
        </Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <Dialog.Content
          ref={sheet}
          aria-describedby={undefined}
          className="fixed inset-x-0 z-50 rounded-t-2xl border-t border-border bg-surface p-4 focus:outline-none"
          style={{ bottom: "var(--kb, 0px)", paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}
        >
          <Dialog.Title className="mb-3 text-sm font-medium text-ink">Scan a page</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
