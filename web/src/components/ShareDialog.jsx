import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Check, Copy, Loader2, X } from "lucide-react";
import { api } from "../api.js";
import { formatDate, plural } from "../lib.js";
import { useCopy } from "../hooks/useCopy.js";

const DURATIONS = [
  [1, "1 hour"],
  [24, "1 day"],
  [168, "7 days"],
  [720, "30 days"],
];

// Share a saved scan: pick how long, see exactly what goes public, then make
// the link. Nothing is published until "Create link".
export function ShareDialog({ scan, me, open, onOpenChange }) {
  const defaultHours = me?.user?.settings?.shareHours ?? 168;
  const [hours, setHours] = useState(defaultHours);
  const prefs = me?.user?.prefs ?? {};
  const name = me?.user?.displayName ?? null;
  const [screenshot, setScreenshot] = useState(prefs.shareScreenshot ?? true);
  // Off unless the person chose otherwise, and only possible with a name set.
  const [showName, setShowName] = useState(Boolean(name && prefs.shareShowName));
  // The preview for one choice of options; a different choice shows loading.
  const [result, setPreview] = useState({ key: null });
  const optionsKey = `${hours}:${screenshot}:${showName}`;
  const preview = result.key === optionsKey ? result : { state: "loading" };
  const [link, setLink] = useState(null);
  const [creating, setCreating] = useState(false);
  const { copied, copy } = useCopy();

  useEffect(() => {
    if (!open || link) return;
    let live = true;
    api
      .sharePreview(scan.id, { hours, screenshot, showName })
      .then((data) => live && setPreview({ key: optionsKey, state: "ready", data }))
      .catch((err) => live && setPreview({ key: optionsKey, state: "error", error: err.message }));
    return () => {
      live = false;
    };
  }, [open, scan.id, hours, screenshot, showName, link, optionsKey]);

  function close(next) {
    onOpenChange(next);
    if (!next) {
      setLink(null);
      setPreview({ key: null });
    }
  }

  async function create() {
    setCreating(true);
    try {
      setLink(await api.createShare(scan.id, { hours, screenshot, showName }));
    } catch (err) {
      setPreview({ key: optionsKey, state: "error", error: err.message });
    } finally {
      setCreating(false);
    }
  }

  const durations = DURATIONS.some(([h]) => h === defaultHours)
    ? DURATIONS
    : [...DURATIONS, [defaultHours, `${defaultHours} hours`]].toSorted((a, b) => a[0] - b[0]);
  const p = preview.data;

  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
        <Dialog.Content className="win fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto focus:outline-none">
          <div className="win-bar sticky top-0 bg-win">
            <Dialog.Title className="truncate">share a read-only copy</Dialog.Title>
            <Dialog.Close aria-label="Close" className="ml-auto text-zinc-500 hover:text-zinc-100">
              <X size={14} />
            </Dialog.Close>
          </div>

          {link ? (
            <div className="p-5 space-y-4">
              <Dialog.Description className="text-sm text-zinc-300">
                Link ready. It works until <strong className="text-zinc-100">{formatDate(link.expiresAt)}</strong>.
              </Dialog.Description>
              <div className="flex gap-2">
                <label className="flex-1 min-w-0">
                  <span className="sr-only">Share link</span>
                  <input
                    readOnly
                    value={link.url}
                    onFocus={(e) => e.target.select()}
                    className="w-full h-10 px-3 rounded-lg border border-edge bg-desk font-mono text-xs text-zinc-100"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => copy(link.url, "share")}
                  className="h-10 px-3 rounded-lg border border-cyan-200/40 text-sm font-semibold text-cyan-100 hover:bg-cyan-200/10 inline-flex items-center gap-1.5"
                >
                  {copied === "share" ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                  {copied === "share" ? "Copied" : "Copy"}
                </button>
              </div>
              <a href="/shares" className="inline-block text-sm text-cyan-200 underline underline-offset-2">
                Manage or revoke your links
              </a>
            </div>
          ) : (
            <div className="p-5 space-y-5">
              <Dialog.Description className="sr-only">Choose how long the link lasts and check what it shows.</Dialog.Description>
              <fieldset className="flex flex-wrap items-center gap-2">
                <legend className="w-full mb-2 text-sm text-zinc-300">Link lasts</legend>
                {durations.map(([h, label]) => (
                  <label key={h} className="cursor-pointer">
                    <input type="radio" name="hours" value={h} checked={hours === h} onChange={() => setHours(h)} className="peer sr-only" />
                    <span className="inline-flex h-8 px-3 items-center rounded-md border border-edge text-sm text-zinc-300 peer-checked:border-cyan-200 peer-checked:text-cyan-100 peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-300">
                      {label}
                    </span>
                  </label>
                ))}
              </fieldset>
              <label className="flex items-center gap-2 text-sm text-zinc-300">
                <input type="checkbox" checked={screenshot} onChange={(e) => setScreenshot(e.target.checked)} className="size-4 accent-cyan-300" />
                Include the screenshot
              </label>
              <label className={`flex items-center gap-2 text-sm ${name ? "text-zinc-300" : "text-zinc-500"}`}>
                <input
                  type="checkbox"
                  checked={showName}
                  disabled={!name}
                  onChange={(e) => setShowName(e.target.checked)}
                  className="size-4 accent-cyan-300"
                />
                {name ? (
                  <>Show my name ({name})</>
                ) : (
                  <>
                    Show my name <a href="/settings/profile" className="underline underline-offset-2">(set one first)</a>
                  </>
                )}
              </label>

              {preview.state === "loading" && (
                <div className="py-6 grid place-items-center text-zinc-500">
                  <Loader2 className="animate-spin" size={18} aria-label="Loading preview" />
                </div>
              )}
              {preview.state === "error" && (
                <p role="alert" className="text-sm text-rose-200">
                  {preview.error}
                </p>
              )}
              {preview.state === "ready" && (
                <>
                  <div className="rounded-lg border border-edge bg-desk p-4 space-y-2 text-sm">
                    <div className="font-mono text-xs text-zinc-500">what the link shows</div>
                    <div className="font-mono text-[13px] text-zinc-100 break-all">
                      {p.snapshot.url?.url}
                      {p.snapshot.url?.query ? "?…" : ""}
                    </div>
                    <ul className="text-zinc-300 space-y-1">
                      <li>
                        Grade {p.snapshot.report?.grade ?? "—"}, {plural(p.snapshot.report?.counts?.trackers ?? 0, "tracker")},{" "}
                        {plural(p.snapshot.total, "request")}
                      </li>
                      <li>
                        {plural(p.snapshot.cookies.total, "cookie")} counted ({p.snapshot.cookies.thirdParty} from other sites)
                      </li>
                      <li>Captured {formatDate(p.snapshot.capturedAt)}</li>
                      <li>{p.snapshot.sharedBy ? `Shared by ${p.snapshot.sharedBy}` : "Doesn't say who shared it"}</li>
                    </ul>
                    {p.screenshot && <img src={p.screenshot} alt="The screenshot that will be shared" className="mt-2 w-full max-h-40 object-cover object-top rounded border border-edge" />}
                    <p className="pt-1 text-xs text-zinc-500">
                      Left out: cookie names and values, the values in web addresses (their names are shown), most request
                      headers, parts of addresses that look like tokens{p.snapshot.sharedBy ? "" : ", and who you are"}.
                    </p>
                  </div>
                  <div className="flex gap-2.5 text-sm text-amber-100">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-300" aria-hidden />
                    <p>
                      Anyone with the link can view this until <strong>{formatDate(p.expiresAt)}</strong>.
                      {p.clamped && " That's when this scan is deleted, so the link can't last longer."} You can revoke it
                      sooner, but copies people already made can&apos;t be taken back.
                    </p>
                  </div>
                </>
              )}

              <div className="flex justify-end gap-2">
                <Dialog.Close className="h-9 px-4 rounded-lg border border-edge text-sm text-zinc-300 hover:bg-white/5">Cancel</Dialog.Close>
                <button
                  type="button"
                  onClick={create}
                  disabled={preview.state !== "ready" || creating}
                  className="h-9 px-4 rounded-lg bg-cyan-200 text-desk text-sm font-semibold hover:bg-cyan-100 disabled:opacity-50"
                >
                  {creating ? "Creating…" : "Create link"}
                </button>
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
