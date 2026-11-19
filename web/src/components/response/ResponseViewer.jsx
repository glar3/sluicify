import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "glisse";
import { Copy, Eye, EyeOff, Maximize2, Search, WrapText, X } from "lucide-react";
import { describeMasking, maskText } from "../../response/mask.js";
import { formatBytes, languageOf } from "../../response/state.js";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";

// The reader is fetched only when a Response is opened (CodeMirror is the heaviest thing in the app, and nobody who never
// opens one should pay for it).
const ResponseReader = lazy(() => import("./ResponseReader.jsx"));

const lines = (s) => (s.match(/\n/g)?.length ?? 0) + 1;

function Loading() {
  return (
    <div role="status" className="flex h-full items-center justify-center p-6 text-xs text-muted">
      Loading the reader…
    </div>
  );
}

// One reader with its tools. Defined at module level on purpose: if it were defined inside ResponseViewer it would be a new
// component on every render and the editor (its scroll position and open search) would be rebuilt on every click.
function ReaderPanel({ expanded, showExpand, shown, language, name, wrap, masked, masking, announce, onWrap, onMask, onCopy, onExpand }) {
  const reader = useRef(null);
  return (
    <div className={`flex min-h-0 flex-col gap-2 ${expanded ? "h-full" : ""}`}>
      {/* Each control is a real button with a text label (an icon is never the only name) and a 44px touch target. */}
      <div role="toolbar" aria-label="Reader tools" className="flex flex-wrap items-center gap-2">
        <Button onClick={() => reader.current?.openSearch()} icon={<Search size={13} aria-hidden />}>
          Search <kbd className="key-cap">/</kbd>
        </Button>
        <Button onClick={onWrap} aria-pressed={wrap} icon={<WrapText size={13} aria-hidden />}>
          Wrap
        </Button>
        <Button onClick={onMask} aria-pressed={!masked} icon={masked ? <Eye size={13} aria-hidden /> : <EyeOff size={13} aria-hidden />}>
          {masked ? "Show original" : "Mask again"}
        </Button>
        <Button onClick={onCopy} icon={<Copy size={13} aria-hidden />}>
          {masked ? "Copy masked" : "Copy original"}
        </Button>
        {showExpand && (
          <Button onClick={onExpand} icon={<Maximize2 size={13} aria-hidden />}>
            Expand
          </Button>
        )}
      </div>
      {masked ? (
        <p className="text-xs text-muted" data-testid="mask-note">
          {describeMasking(masking)}. Masking is best effort and can miss secrets; the saved text is unchanged.
        </p>
      ) : (
        <p role="note" className="text-xs text-warning" data-testid="original-note">
          Showing the original text. It can contain secrets. Copy puts the original on your clipboard.
        </p>
      )}
      <div className={`code-inset min-h-0 overflow-hidden rounded-md border border-strong ${expanded ? "flex-1" : "h-80"}`} data-testid={expanded ? "reader-expanded" : "reader-inline"}>
        <Suspense fallback={<Loading />}>
          <ResponseReader ref={reader} text={shown} language={language} wrap={wrap} label={`${name}, captured response text, read only`} />
        </Suspense>
      </div>
      <p role="status" aria-live="polite" className="min-h-4 text-xs text-ink">
        {announce}
      </p>
    </div>
  );
}

// text: the saved text exactly as the server returned it. It is shown masked unless the reader asks for the original, and
// the choice is not remembered: every response opens masked.
export function ResponseViewer({ item, text, name }) {
  const [masked, setMasked] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [announce, setAnnounce] = useState("");
  const [open, setOpen] = useState(false);
  const phone = useMediaQuery("(max-width: 639px)");
  const masking = useMemo(() => maskText(text), [text]);
  const shown = masked ? masking.text : text;
  const language = languageOf(item);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const say = (message) => {
    setAnnounce(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAnnounce(""), 4000);
  };

  async function copy() {
    try {
      await navigator.clipboard.writeText(shown);
      say(masked ? `Copied the masked text${masking.count ? ` (${masking.count} hidden)` : ""}.` : "Copied the original text. It may contain secrets.");
    } catch {
      say("Could not copy. Select the text and copy it yourself.");
    }
  }

  const panel = {
    shown,
    language,
    name,
    wrap,
    masked,
    masking,
    announce,
    onWrap: () => setWrap((w) => !w),
    onMask: () => setMasked((m) => !m),
    onCopy: copy,
    onExpand: () => setOpen(true),
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">
        <span className="font-mono">{language === "css" ? "CSS" : "JavaScript"}</span> · {formatBytes(item.bytes)} · {lines(text).toLocaleString("en-US")} lines · decoded text as the scanner&apos;s browser read it, not the bytes on the wire
      </p>
      {phone ? (
        // A phone gets a full-screen reader: a cramped inline editor is worse than none.
        <Button variant="filled" onClick={() => setOpen(true)} className="w-full min-h-11">
          Read response
        </Button>
      ) : (
        <ReaderPanel {...panel} expanded={false} showExpand />
      )}

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/60" />
          <Dialog.Content
            aria-describedby="reader-desc"
            className={`float-layer fixed z-[70] flex flex-col gap-2 border border-border bg-surface p-3 focus:outline-none sm:p-4 ${phone ? "inset-0 rounded-none" : "inset-x-[6vw] inset-y-[5vh] rounded-xl"}`}
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="truncate font-display text-base font-semibold text-ink">{name} (saved response)</Dialog.Title>
                <Dialog.Description id="reader-desc" className="text-xs text-muted">
                  Read-only. Saved text, never fetched again.
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button aria-label="Close reader" icon={<X size={16} aria-hidden />} className="shrink-0" />
              </Dialog.Close>
            </div>
            <div className="min-h-0 flex-1">
              <ReaderPanel {...panel} expanded showExpand={false} />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
