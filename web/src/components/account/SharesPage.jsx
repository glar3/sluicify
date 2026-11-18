import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpDown, Ban, Calendar, Check, ChevronDown, CircleDot, Clock, Copy, ExternalLink, FileText, FolderOpen, Globe, Pencil, Search, Settings2, Trash2, X } from "lucide-react";
import { Button } from "glisse";
import { api } from "../../api.js";
import { formatDate, relativeAgo, timeLeft, trimUrl } from "../../lib.js";
import { useCopy } from "../../hooks/useCopy.js";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import { dialogClass, enter, overlayClass, useConfirm } from "../settings/ui.jsx";
import { ActionMenu } from "../ActionMenu.jsx";
import { Radio, Section } from "../Toolbar.jsx";
import { ShareFields } from "../share/ShareFields.jsx";
import { hoursOf } from "../share/logic.js";
import { LoadError, Spinner, Status, button, focusMenu, useLoad } from "./shared.jsx";
import { EXPIRES, SHARE_SORTS, dateProblem, emptyKind, emptyShareFilters, filterShares, linkHost, linkTitle, sectionsOf } from "./libraryLogic.js";
import { DateRange, EmptyState, LibraryRow, LibrarySection, LibraryToolbar, PageHeader, TextDialog, selectClass } from "./libraryUi.jsx";

const STATUS = {
  active: ["Active", "text-success"],
  expired: ["Expired", "text-muted"],
  revoked: ["Stopped", "text-danger"],
};
const STATUS_FILTER = [
  ["active", "Active"],
  ["revoked", "Stopped"],
  ["expired", "Expired"],
];
const EXPIRES_TEXT = { "24h": "Within 24 hours", "7d": "Within 7 days", "30d": "Within 30 days" };
const dayText = (iso) => new Date(`${iso}T00:00`).toLocaleDateString(undefined, { dateStyle: "medium" });

export function SharesPage({ me, title }) {
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const focusLink = query.get("link");
  const [filters, setFilters] = useState({ ...emptyShareFilters, scan: query.get("scan") ?? "" });
  const [status, setStatus] = useState(null);
  const [editing, setEditing] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [shown, setShown] = useState(null); // the link whose full address is revealed
  const [open, setOpen] = useState({});
  const handled = useRef(false);
  const phone = useMediaQuery("(max-width: 639px)");
  // Arriving from "Manage this link": once, open that link's settings (or say it is gone).
  const load = useCallback(async () => {
    const [list, groups] = await Promise.all([api.shares(), api.groups()]);
    if (focusLink && !handled.current) {
      handled.current = true;
      const target = list.find((s) => s.id === focusLink);
      if (target?.status === "active") setEditing(target);
      else if (!target) setStatus({ tone: "error", text: "That link isn't available any more. It may have been deleted." });
    }
    return { list, groups, at: Date.now() };
  }, [focusLink]);
  const [state, reload] = useLoad(load);
  const [ask, confirmDialog] = useConfirm();
  const { copied, copy } = useCopy();
  const [copyFailed, setCopyFailed] = useState(null);

  useEffect(() => {
    if (state.data && focusLink) document.querySelector(`[data-row="${CSS.escape(focusLink)}"]`)?.scrollIntoView({ block: "center" });
  }, [state.data, focusLink]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  // The source-scan restriction also lives in the address (?scan=), so it is dropped there too.
  const dropScan = () => {
    set({ scan: "" });
    const url = new URL(window.location.href);
    url.searchParams.delete("scan");
    window.history.replaceState(null, "", url);
  };
  const clearAll = () => {
    setFilters(emptyShareFilters);
    if (filters.scan) dropScan();
  };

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

  if (state.status !== "ready") {
    return (
      <>
        <PageHeader title={title} />
        {state.status === "loading" ? <Spinner /> : <LoadError error={state.error} reload={reload} />}
      </>
    );
  }

  const { list, groups, at } = state.data;
  const hosts = [...new Set(list.map(linkHost).filter(Boolean))].toSorted();
  const items = filterShares(list, filters, at);
  const sourceScan = filters.scan ? list.find((s) => s.scanId === filters.scan) : null;
  const sourceTitle = sourceScan ? linkTitle({ ...sourceScan, name: null }) : "this scan";
  const groupName = (id) => (id === "none" ? "Ungrouped" : (groups.find((g) => g.id === id)?.name ?? "Group"));

  const chips = [];
  const f = filters;
  if (f.q) chips.push({ key: "q", icon: Search, text: `Search: ${f.q}`, clear: () => set({ q: "" }) });
  if (f.scan) chips.push({ key: "scan", icon: FileText, text: `Scan: ${sourceTitle}`, clear: dropScan });
  if (f.host) chips.push({ key: "host", icon: Globe, text: f.host, clear: () => set({ host: "" }) });
  if (f.group) chips.push({ key: "group", icon: FolderOpen, text: groupName(f.group), clear: () => set({ group: "" }) });
  if (f.status) chips.push({ key: "status", icon: CircleDot, text: STATUS_FILTER.find(([v]) => v === f.status)?.[1] ?? f.status, clear: () => set({ status: "" }) });
  if (f.from) chips.push({ key: "from", icon: Calendar, text: `Created from ${dayText(f.from)}`, clear: () => set({ from: "" }) });
  if (f.to) chips.push({ key: "to", icon: Calendar, text: `Created to ${dayText(f.to)}`, clear: () => set({ to: "" }) });
  if (f.expires) chips.push({ key: "expires", icon: Clock, text: `Expires ${EXPIRES_TEXT[f.expires].toLowerCase()}`, clear: () => set({ expires: "" }) });
  if (f.sort !== "newest") chips.push({ key: "sort", icon: ArrowUpDown, text: SHARE_SORTS.find(([v]) => v === f.sort)?.[1] ?? f.sort, clear: () => set({ sort: "newest" }) });

  const onlyScan = f.scan && !f.q && !f.host && !f.group && !f.status && !f.from && !f.to && !f.expires;
  const kind = emptyKind({ all: list.length, total: items.length, filters });
  const empty = kind === "match" && onlyScan ? "scan" : kind;
  const sections = empty === "none" ? [] : sectionsOf(items, groups, chips.length > 0, (s) => s.scanGroupId);

  const panel = () => (
    <div className="space-y-4 text-sm">
      <Section title="Website">
        <select aria-label="Website" value={filters.host} onChange={(e) => set({ host: e.target.value })} className={selectClass}>
          <option value="">All websites</option>
          {hosts.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
      </Section>
      {groups.length > 0 && (
        <Section title="Group">
          <select aria-label="Group" value={filters.group} onChange={(e) => set({ group: e.target.value })} className={selectClass}>
            <option value="">All groups</option>
            <option value="none">Ungrouped</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </Section>
      )}
      <Section title="Status">
        <select aria-label="Status" value={filters.status} onChange={(e) => set({ status: e.target.value })} className={selectClass}>
          <option value="">Any status</option>
          {STATUS_FILTER.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </Section>
      <Section title="Created">
        <DateRange from={filters.from} to={filters.to} onFrom={(from) => set({ from })} onTo={(to) => set({ to })} />
      </Section>
      <Section title="Expires">
        <select aria-label="Expires" value={filters.expires} onChange={(e) => set({ expires: e.target.value })} className={selectClass}>
          <option value="">Any time</option>
          {Object.keys(EXPIRES).map((v) => (
            <option key={v} value={v}>
              {EXPIRES_TEXT[v]}
            </option>
          ))}
        </select>
      </Section>
      <Section title="Sort">
        {SHARE_SORTS.map(([value, label]) => (
          <Radio key={value} name="shares-sort" checked={filters.sort === value} onChange={() => set({ sort: value })}>
            {label}
          </Radio>
        ))}
      </Section>
    </div>
  );

  return (
    <>
      <PageHeader title={title} />
      <LibraryToolbar label="Search links, scans, or websites" typed={filters.q} setTyped={(q) => set({ q })} phone={phone} chips={chips} panel={panel} onClearAll={empty ? undefined : clearAll} />

      <div className="mt-4 min-h-5">
        <Status status={status} />
        {filters.scan && !empty && (
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
            <span>
              Links for <span className="font-medium text-ink">{sourceTitle}</span>
            </span>
            <button type="button" onClick={dropScan} className="inline-flex min-h-11 items-center text-accent underline underline-offset-2 fine:min-h-8">
              Show all links
            </button>
          </p>
        )}
      </div>

      <div className="mt-2 space-y-8">
        {empty === "none" && (
          <EmptyState
            title="No share links yet"
            action={
              <a href="/history" className={button}>
                Go to My scans
              </a>
            }
          >
            Share a saved scan from My scans to make a link.
          </EmptyState>
        )}
        {empty === "scan" && (
          <EmptyState
            title={`No share links for ${sourceTitle}`}
            action={
              <Button type="button" onClick={dropScan}>
                Show all links
              </Button>
            }
          >
            This scan has no links yet. Share it from My scans to make one.
          </EmptyState>
        )}
        {empty === "group" && (
          <EmptyState
            title={filters.group === "none" ? "No links for ungrouped scans" : `No links in ${groupName(filters.group)}`}
            action={
              <Button type="button" onClick={() => set({ group: "" })}>
                View all links
              </Button>
            }
          >
            Links appear here when a scan in this group is shared.
          </EmptyState>
        )}
        {empty === "match" && (
          <EmptyState
            title="No links match your filters"
            action={
              <Button type="button" onClick={clearAll}>
                Clear filters
              </Button>
            }
          >
            {dateProblem(filters.from, filters.to) ? "The date range is backwards: To is earlier than From." : "Try a different search, or remove a filter."}
          </EmptyState>
        )}

        {sections.map((section) => (
          <LibrarySection
            key={section.id}
            section={section}
            expanded={open[section.id] !== false}
            onToggle={() => setOpen((o) => ({ ...o, [section.id]: o[section.id] === false }))}
            emptyText="No links for scans in this group yet."
          >
            {section.rows.map((s) => {
              const live = s.status === "active";
              const [label, tone] = STATUS[s.status] ?? STATUS.expired;
              const name = linkTitle(s);
              const revealed = shown === s.id && live && s.url;
              return (
                <LibraryRow
                  key={s.id}
                  rowId={s.id}
                  tone={s.id === focusLink ? "bg-accent-soft/40" : ""}
                  title={name}
                  titleHint={name}
                  actions={
                    <>
                      {live && s.url && (
                        <Button type="button" className="min-w-32 flex-1 sm:flex-none" onClick={() => copyLink(s)}>
                          {copied === s.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                          {copied === s.id ? "Copied" : "Copy link"}
                        </Button>
                      )}
                      <ActionMenu
                        aria-label={`More actions for ${name}`}
                        items={[
                          { label: "Rename link", icon: <Pencil size={14} aria-hidden />, onSelect: () => (focusMenu(s.id), setRenaming(s)) },
                          { label: "Change sharing settings", icon: <Settings2 size={14} aria-hidden />, disabled: !live, onSelect: () => (focusMenu(s.id), setEditing(s)) },
                          "separator",
                          { label: "Stop sharing now", destructive: true, icon: <Ban size={14} aria-hidden />, disabled: !live, onSelect: () => stop(s) },
                          { label: "Delete link", destructive: true, icon: <Trash2 size={14} aria-hidden />, onSelect: () => remove(s) },
                        ]}
                      />
                    </>
                  }
                  line={
                    <span className="truncate" title={s.scanUrl}>
                      {trimUrl(s.scanUrl)}
                    </span>
                  }
                  time={<span title={formatDate(s.createdAt)}>Created {relativeAgo(s.createdAt)}</span>}
                  foot={
                    <>
                      {live && s.url && (
                        <>
                          <button
                            type="button"
                            aria-expanded={Boolean(revealed)}
                            aria-controls={`addr-${s.id}`}
                            onClick={() => setShown(revealed ? null : s.id)}
                            className="inline-flex min-h-11 items-center gap-1 whitespace-nowrap text-accent underline underline-offset-2 hover:text-accent-hover fine:min-h-8"
                          >
                            View share link
                            <ChevronDown size={14} aria-hidden className={`transition-transform motion-reduce:transition-none ${revealed ? "rotate-180" : ""}`} />
                          </button>
                          <span aria-hidden className="mx-2 text-faint">
                            ·
                          </span>
                        </>
                      )}
                      <span className={`font-medium ${tone}`}>{label}</span>
                    </>
                  }
                  footTime={
                    <span title={formatDate(s.revokedAt ?? s.expiresAt)}>
                      {s.revokedAt ? `Stopped ${relativeAgo(s.revokedAt)}` : live ? `Expires ${timeLeft(s.expiresAt)}` : `Expired ${relativeAgo(s.expiresAt)}`}
                    </span>
                  }
                >
                  {copyFailed === s.id && (
                    <p role="alert" className="mt-2 text-sm text-danger">
                      Couldn&apos;t copy automatically. Open View share link and copy it from there.
                    </p>
                  )}
                  {revealed && (
                    <div id={`addr-${s.id}`} className="mt-3 space-y-3 rounded-lg border border-border bg-surface p-3">
                      <label htmlFor={`addr-field-${s.id}`} className="block text-xs font-medium text-muted">
                        Share link
                      </label>
                      <textarea
                        id={`addr-field-${s.id}`}
                        readOnly
                        rows={2}
                        value={s.url}
                        onFocus={(e) => e.target.select()}
                        className="block w-full min-w-0 resize-none break-all rounded-md border border-strong bg-desk p-2 font-mono text-xs text-ink"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" onClick={() => copyLink(s)}>
                          {copied === s.id ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                          {copied === s.id ? "Copied" : "Copy link"}
                        </Button>
                        <a href={s.url} target="_blank" rel="noopener noreferrer" className={`${button} px-4 text-sm`}>
                          Open shared report
                          <ExternalLink size={13} aria-hidden />
                        </a>
                      </div>
                    </div>
                  )}
                </LibraryRow>
              );
            })}
          </LibrarySection>
        ))}
      </div>

      {confirmDialog}
      {renaming && (
        <TextDialog
          title="Rename link"
          label="Link name"
          help="Only visible to you. Leave it empty to use the scan's name."
          initial={renaming.name ?? ""}
          confirm="Save name"
          optional
          onClose={() => setRenaming(null)}
          returnTo={renaming.id}
          onSubmit={async (name) => {
            await api.updateShare(renaming.id, { name: name || null });
            setStatus({ tone: "ok", text: "Link name saved. Nothing else about the link changed." });
            reload();
          }}
        />
      )}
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
              <p className="truncate text-[15px] font-medium text-ink">{linkTitle(share)}</p>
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
