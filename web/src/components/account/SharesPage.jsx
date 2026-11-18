import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Copy, Settings2, Trash2, Ban, X } from "lucide-react";
import { Button, Menu } from "glisse";
import { api } from "../../api.js";
import { formatDate, relativeAgo, timeLeft, trimUrl } from "../../lib.js";
import { useCopy } from "../../hooks/useCopy.js";
import { dialogClass, enter, overlayClass, useConfirm } from "../settings/ui.jsx";
import { ShareFields } from "../share/ShareFields.jsx";
import { hoursOf } from "../share/logic.js";
import { LoadError, Notice, Spinner, Status, button, focusMenu, useLoad } from "./shared.jsx";

const STATUS = {
  active: ["Active", "text-success"],
  expired: ["Expired", "text-muted"],
  revoked: ["Stopped", "text-danger"],
};

// The address people open, shortened for the page: the full one is what Copy link writes.
function shortLink(url) {
  try {
    const u = new URL(url);
    const id = u.hash.slice(1);
    return `${u.host}/s#${id.slice(0, 4)}…${id.slice(-4)}`;
  } catch {
    return "";
  }
}

const titleOf = (s) => s.scanName ?? (trimUrl(s.scanUrl) || "scan");

export function SharesPage({ me }) {
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const [onlyScan, setOnlyScan] = useState(query.get("scan"));
  const focusLink = query.get("link");
  const [status, setStatus] = useState(null);
  const [editing, setEditing] = useState(null);
  const handled = useRef(false);
  // Arriving from "Manage this link": once, open that link's settings (or say it is gone).
  const load = useCallback(async () => {
    const list = await api.shares();
    if (focusLink && !handled.current) {
      handled.current = true;
      const target = list.find((s) => s.id === focusLink);
      if (target?.status === "active") setEditing(target);
      else if (!target) setStatus({ tone: "error", text: "That link isn't available any more. It may have been deleted." });
    }
    return list;
  }, [focusLink]);
  const [state, reload] = useLoad(load);
  const [ask, confirmDialog] = useConfirm();
  const { copied, copy } = useCopy();
  const [copyFailed, setCopyFailed] = useState(null);

  const shares = state.data;
  const shown = shares && onlyScan ? shares.filter((s) => s.scanId === onlyScan) : shares;
  const scanTitle = shares?.find((s) => s.scanId === onlyScan);

  useEffect(() => {
    if (shares && focusLink) document.querySelector(`[data-row="${CSS.escape(focusLink)}"]`)?.scrollIntoView({ block: "center" });
  }, [shares, focusLink]);

  async function run(fn, done) {
    setStatus(null);
    try {
      await fn();
      setStatus({ tone: "ok", text: done });
    } catch (err) {
      setStatus({ tone: "error", text: err.message });
    }
    reload();
  }

  async function stop(s) {
    focusMenu(s.id);
    const yes = await ask({
      title: "Stop sharing now?",
      body: "The link stops working straight away and the shared copy is removed. Anyone opening it sees that sharing was stopped. Your saved scan stays in My scans, and you can make a new link later.",
      confirm: "Stop sharing",
      destructive: true,
    });
    if (yes) run(() => api.revokeShare(s.id), "Sharing stopped. The link no longer works.");
  }

  async function remove(s) {
    focusMenu(s.id);
    const yes = await ask({
      title: "Delete this link?",
      body: "The link is removed from this list and stops working. Anyone opening it sees that it can't be found. Your saved scan is not deleted.",
      confirm: "Delete link",
      destructive: true,
    });
    if (yes) run(() => api.deleteShare(s.id), "Link deleted. The saved scan is still in My scans.");
  }

  async function copyLink(s) {
    setCopyFailed(null);
    if (!(await copy(s.url, s.id))) setCopyFailed(s.id);
  }

  if (state.status === "loading") return <Spinner />;
  if (state.status === "error") return <LoadError error={state.error} reload={reload} />;

  return (
    <>
      {onlyScan && (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 text-sm text-muted">
          <span>
            Links for <span className="font-medium text-ink">{scanTitle ? titleOf(scanTitle) : "this scan"}</span>
          </span>
          <button type="button" onClick={() => setOnlyScan(null)} className="inline-flex min-h-11 items-center text-accent underline underline-offset-2 fine:min-h-8">
            Show all links
          </button>
        </p>
      )}
      <div className="mb-3 min-h-5">
        <Status status={status} />
      </div>

      {!shown.length ? (
        <Notice
          action={
            onlyScan ? (
              <Button type="button" onClick={() => setOnlyScan(null)}>
                Show all links
              </Button>
            ) : (
              <a href="/history" className={button}>
                My scans
              </a>
            )
          }
        >
          {onlyScan ? "This scan has no share links." : "No links yet. Share a saved scan to make one."}
        </Notice>
      ) : (
        <div className="win">
          <ul className="divide-y divide-border/60">
            {shown.map((s) => {
              const live = s.status === "active";
              const [label, tone] = STATUS[s.status] ?? STATUS.expired;
              return (
                <li key={s.id} data-row={s.id} className={`p-4 sm:p-6 ${s.id === focusLink ? "bg-accent-soft/40" : ""}`}>
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-baseline gap-3">
                        <span className="truncate text-[15px] font-medium text-ink" title={s.scanUrl}>
                          {titleOf(s)}
                        </span>
                        <span className={`shrink-0 text-xs font-medium ${tone}`}>{label}</span>
                      </div>
                      {s.scanName && <div className="truncate font-mono text-xs text-muted">{trimUrl(s.scanUrl)}</div>}
                      <div className="text-sm text-muted" title={formatDate(s.revokedAt ?? s.expiresAt)}>
                        {s.revokedAt
                          ? `Stopped ${relativeAgo(s.revokedAt)}`
                          : live
                            ? `Expires ${timeLeft(s.expiresAt)}`
                            : `Expired ${relativeAgo(s.expiresAt)}`}
                      </div>
                      {live && s.url && (
                        <div className="flex items-center gap-2 pt-1 text-xs text-faint">
                          <span>Share link</span>
                          <code className="min-w-0 truncate font-mono text-muted">{shortLink(s.url)}</code>
                        </div>
                      )}
                      <div className="text-xs text-faint">Created {relativeAgo(s.createdAt)}</div>
                      {copyFailed === s.id && (
                        <p role="alert" className="text-xs text-danger">
                          Couldn&apos;t copy automatically. Open the link settings to select it.
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 sm:shrink-0">
                      {live && s.url && (
                        <Button type="button" className="min-w-32 flex-1 sm:flex-none" onClick={() => copyLink(s)}>
                          {copied === s.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                          {copied === s.id ? "Copied" : "Copy link"}
                        </Button>
                      )}
                      <Menu
                        aria-label={`More actions for ${titleOf(s)}`}
                        items={[
                          { label: "Change sharing settings", icon: <Settings2 size={14} aria-hidden />, disabled: !live, onSelect: () => (focusMenu(s.id), setEditing(s)) },
                          "separator",
                          { label: "Stop sharing now", icon: <Ban size={14} aria-hidden />, disabled: !live, onSelect: () => stop(s) },
                          { label: "Delete link", icon: <Trash2 size={14} aria-hidden />, onSelect: () => remove(s) },
                        ]}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {confirmDialog}
      {editing && (
        <ShareEditor
          share={editing}
          me={me}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setStatus({ tone: "ok", text: "Link settings saved. The link address is unchanged." });
            reload();
          }}
        />
      )}
    </>
  );
}

// The settings of one existing link. It never changes the link's address, the account's defaults, or the scan.
function ShareEditor({ share, me, onClose, onSaved }) {
  const [value, setValue] = useState({ choice: "keep", custom: "", screenshot: share.screenshot, showName: share.showName });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const sending = useRef(false);
  const hours = hoursOf(value);
  const dirty = value.choice !== "keep" || value.screenshot !== share.screenshot || value.showName !== share.showName;
  const valid = hours !== null;
  const name = me?.user?.displayName ?? null;

  async function save() {
    if (sending.current || !dirty || !valid) return;
    sending.current = true;
    setSaving(true);
    setError(null);
    const patch = {};
    if (hours !== undefined) patch.hours = hours;
    if (value.screenshot !== share.screenshot) patch.screenshot = value.screenshot;
    if (value.showName !== share.showName) patch.showName = value.showName;
    try {
      await api.updateShare(share.id, patch);
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content
          ref={enter}
          aria-describedby="share-editor-note"
          onCloseAutoFocus={(e) => (e.preventDefault(), focusMenu(share.id))}
          className={`${dialogClass} max-w-lg focus:outline-none`}
        >
          <div className="win-bar sticky top-0 z-10">
            <Dialog.Title className="truncate">Sharing settings</Dialog.Title>
            <Dialog.Close aria-label="Close" className="ml-auto grid size-11 fine:size-7 place-items-center rounded-md text-muted hover:bg-wash/5 hover:text-ink">
              <X size={14} />
            </Dialog.Close>
          </div>
          <div className="space-y-5 p-5 sm:p-6">
            <div className="min-w-0">
              <p className="truncate text-[15px] font-medium text-ink">{titleOf(share)}</p>
              <p className="mt-1 text-sm text-muted">This link keeps the same address.</p>
            </div>
            <ShareFields
              value={value}
              onChange={(patch) => setValue((v) => ({ ...v, ...patch }))}
              defaultHours={me?.user?.settings?.shareHours ?? 168}
              keepLabel="Keep current"
              keepNote={`Expires ${formatDate(share.expiresAt)}.`}
              scanExpiresAt={share.scanExpiresAt}
              screenshotAvailable={share.screenshotAvailable || share.screenshot}
              name={name}
            />
            <p id="share-editor-note" className="text-sm text-muted">
              Changes apply to anyone opening the link from now on. Copies already saved or sent can&apos;t be recalled.
            </p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Dialog.Close asChild>
                <Button type="button">Cancel</Button>
              </Dialog.Close>
              <Button variant="filled" type="button" onClick={save} disabled={!dirty || !valid || saving}>
                {saving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
