import { useEffect, useId, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button, Input } from "glisse";
import { Check, Copy, Loader2, X } from "lucide-react";
import { api } from "../api.js";
import { formatDate } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";
import { dialogClass, enter, overlayClass } from "./settings/ui.jsx";
import { ShareFields, ShareWarning } from "./share/ShareFields.jsx";
import { choiceFor, hoursOf } from "./share/logic.js";
import { nameProblem } from "./account/libraryLogic.js";

// Share a saved scan: how long, screenshot, name. Nothing is published until "Create link",
// and the account's saved defaults are only the starting point: they are never changed here.
export function ShareDialog({ scan, me, open, onOpenChange, onCloseFocus }) {
  const defaultHours = me?.user?.settings?.shareHours ?? 168;
  const prefs = me?.user?.prefs ?? {};
  const name = me?.user?.displayName ?? null;
  const hasShot = Boolean(scan.screenshot);
  const [value, setValue] = useState(() => ({
    ...choiceFor(defaultHours, defaultHours),
    screenshot: prefs.shareScreenshot ?? true,
    showName: Boolean(name && prefs.shareShowName),
  }));
  const [linkName, setLinkName] = useState("");
  const [link, setLink] = useState(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);
  const sending = useRef(false);
  const hours = hoursOf(value);
  const nameBad = nameProblem(linkName, { optional: true });
  const ready = typeof hours === "number" && !nameBad;
  const nameId = useId();

  function close(next) {
    onOpenChange(next);
    if (!next) {
      setLink(null);
      setError(null);
      setLinkName("");
    }
  }

  // One request per press, however fast the clicks come.
  async function create() {
    if (sending.current || !ready) return;
    sending.current = true;
    setCreating(true);
    setError(null);
    try {
      setLink(await api.createShare(scan.id, { hours, screenshot: hasShot && value.screenshot, showName: Boolean(name) && value.showName, ...(linkName.trim() ? { name: linkName.trim() } : {}) }));
    } catch (err) {
      setError(err.message);
    } finally {
      sending.current = false;
      setCreating(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content
          ref={enter}
          aria-describedby={undefined}
          onCloseAutoFocus={onCloseFocus ? (e) => (e.preventDefault(), onCloseFocus()) : undefined}
          className={`${dialogClass} max-w-lg focus:outline-none`}
        >
          <div className="win-bar sticky top-0 z-10">
            <Dialog.Title className="truncate">{link ? "Link ready" : "Share report"}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="ml-auto grid size-11 fine:size-7 place-items-center rounded-md text-muted hover:bg-wash/5 hover:text-ink">
              <X size={14} />
            </Dialog.Close>
          </div>
          {link ? (
            <LinkReady link={link} onDone={() => close(false)} />
          ) : (
            <div className="space-y-5 p-5 sm:p-6">
              <div className="space-y-1.5">
                <label htmlFor={nameId} className="text-sm font-medium text-ink">
                  Link name (optional)
                </label>
                <Input
                  id={nameId}
                  value={linkName}
                  onValueChange={setLinkName}
                  placeholder="For security review"
                  maxLength={160}
                  autoComplete="off"
                  aria-describedby={`${nameId}-help`}
                  aria-invalid={nameBad && linkName ? true : undefined}
                  style={{ maxWidth: "none" }}
                />
                <p id={`${nameId}-help`} className="text-sm text-muted">
                  Only visible to you
                </p>
                {nameBad && linkName && <p className="text-sm text-danger">{nameBad}</p>}
              </div>
              <ShareFields
                value={value}
                onChange={(patch) => setValue((v) => ({ ...v, ...patch }))}
                defaultHours={defaultHours}
                scanExpiresAt={scan.expiresAt}
                screenshotAvailable={hasShot}
                name={name}
              />
              <ShareWarning />
              {error && (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Dialog.Close asChild>
                  <Button type="button">Cancel</Button>
                </Dialog.Close>
                <Button variant="filled" type="button" onClick={create} disabled={!ready || creating}>
                  {creating && <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden />}
                  {creating ? "Creating…" : error ? "Try again" : "Create link"}
                </Button>
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// The finished link. The field holds the whole address (it scrolls, and can be selected and copied by hand);
// Copy link writes it to the clipboard only when pressed.
function LinkReady({ link, onDone }) {
  const { copied, copy } = useCopy();
  const [failed, setFailed] = useState(false);
  const field = useRef(null);
  const copyButton = useRef(null);
  useEffect(() => copyButton.current?.focus(), []);

  async function press() {
    const ok = await copy(link.url, "share");
    setFailed(!ok);
    if (!ok) field.current?.select();
  }

  return (
    <div className="space-y-5 p-5 sm:p-6">
      <div>
        <h2 className="font-display text-xl font-semibold tracking-tight text-ink">Link ready.</h2>
        <p className="mt-1 text-sm text-muted">
          Expires {formatDate(link.expiresAt)}
          {link.clamped ? ", when this scan is deleted" : ""}.
        </p>
      </div>
      <div>
        <Input
          ref={field}
          readOnly
          aria-label="Share link"
          value={link.url}
          onFocus={(e) => e.target.select()}
          className="min-w-0 font-mono text-xs"
          style={{ maxWidth: "none" }}
        />
        {failed && (
          <p role="alert" className="mt-2 text-sm text-danger">
            Couldn&apos;t copy automatically. The link is selected: press Ctrl+C (or Cmd+C).
          </p>
        )}
        <a href={`/shares?link=${encodeURIComponent(link.id)}`} className="mt-3 inline-flex min-h-11 items-center text-sm text-muted underline underline-offset-2 hover:text-ink fine:min-h-8">
          Manage this link
        </a>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" onClick={onDone}>
          Done
        </Button>
        <Button ref={copyButton} variant="filled" type="button" onClick={press}>
          {copied === "share" ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          {copied === "share" ? "Copied" : "Copy link"}
        </Button>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {copied === "share" ? "Link copied" : ""}
      </p>
    </div>
  );
}
