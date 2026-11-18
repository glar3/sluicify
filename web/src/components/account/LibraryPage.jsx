import { useCallback, useEffect, useId, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpDown, Calendar, ChevronDown, ExternalLink, FolderInput, FolderOpen, FolderPlus, Globe, Link2, Pencil, Search, Share2, Trash2 } from "lucide-react";
import { Button, Input, Menu } from "glisse";
import { api } from "../../api.js";
import { dropLocal, formatDate, partitionOf, relativeAgo, safeHref, timeLeft, trimUrl } from "../../lib.js";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import { dialogClass, enter, overlayClass, useConfirm } from "../settings/ui.jsx";
import { ChipRow, FiltersControl, Radio, Section } from "../Toolbar.jsx";
import { LoadError, Notice, Spinner, Status, button, focusMenu, giveBack } from "./shared.jsx";
import { ShareDialog } from "../ShareDialog.jsx";
import { PAGE, emptyFilters, nameProblem, queryOf, titleOf } from "./libraryLogic.js";

const select = "h-11 fine:h-9 w-full rounded-md border border-strong bg-surface px-3 text-sm text-ink hover:bg-raised";
const SORTS = [
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
  ["name", "Name A to Z"],
  ["expiring", "Deleting soonest"],
];

export function LibraryPage({ me }) {
  const [filters, setFilters] = useState(emptyFilters);
  const [typed, setTyped] = useState("");
  const [view, setView] = useState({ status: "loading" });
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [dialog, setDialog] = useState(null); // { kind: "rename" | "move" | "group" | "share", ... }
  const [open, setOpen] = useState({}); // section id -> expanded (default open)
  const [ask, confirmDialog] = useConfirm();
  const phone = useMediaQuery("(max-width: 639px)");
  const latest = useRef(0);

  // Search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === typed ? f : { ...f, q: typed })), 250);
    return () => clearTimeout(t);
  }, [typed]);

  // Every change of filter or page size reloads from the server, which searches all saved scans.
  const query = queryOf(filters, limit);
  const key = JSON.stringify(query);
  const reload = useCallback(
    async (q = query) => {
      const mine = ++latest.current;
      setBusy(true);
      try {
        const data = await api.library(q);
        if (mine === latest.current) setView({ status: "ready", data });
      } catch (err) {
        if (mine === latest.current) setView((v) => (v.status === "ready" ? { ...v, stale: err.message } : { status: "error", error: err.message }));
      } finally {
        if (mine === latest.current) setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  useEffect(() => {
    reload();
  }, [reload]);

  const set = (patch) => {
    setFilters((f) => ({ ...f, ...patch }));
    setLimit(PAGE);
  };
  const filtersOn = activeChips(filters, set, setTyped).length > 0;

  async function act(fn, done) {
    setStatus(null);
    try {
      await fn();
      if (done) setStatus({ tone: "ok", text: done });
    } catch (err) {
      setStatus({ tone: "error", text: err.message });
      throw err;
    } finally {
      reload();
    }
  }

  async function remove(row) {
    focusMenu(row.id);
    const n = row.shares;
    const yes = await ask({
      title: "Delete this saved scan?",
      body: n
        ? `The scan is deleted for good. Its ${n === 1 ? "1 active share link stops" : `${n} active share links stop`} working right away.`
        : "The scan is deleted for good. It has no active share links.",
      confirm: "Delete scan",
      destructive: true,
    });
    if (!yes) return;
    act(async () => {
      await api.deleteScan(row.id);
      await dropLocal(partitionOf(me.user), row.id);
    }, "Scan deleted.").catch(() => {});
  }

  async function removeGroup(group) {
    const yes = await ask({
      title: `Delete the group "${group.name}"?`,
      body: "Only the group is deleted. Its scans are not deleted: they move to Ungrouped.",
      confirm: "Delete group",
      destructive: true,
    });
    if (yes) act(() => api.deleteGroup(group.id), `Group deleted. Its scans are now in Ungrouped.`).catch(() => {});
  }

  if (view.status === "loading") return <Spinner />;
  if (view.status === "error") return <LoadError error={view.error} reload={() => reload()} />;

  const { items, total, saved, groups, hosts } = view.data;
  const sections = buildSections(items, groups, filtersOn);

  const panel = () => (
    <div className="space-y-4 text-sm">
      <Section title="Website">
        <select aria-label="Website" value={filters.host} onChange={(e) => set({ host: e.target.value })} className={select}>
          <option value="">All websites</option>
          {hosts.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
      </Section>
      <Section title="Scanned">
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-xs text-muted">
            From
            <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} className={select} />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            To
            <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} className={select} />
          </label>
        </div>
      </Section>
      <Section title="Sharing">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-ink fine:min-h-9">
          <input type="checkbox" data-menu-item checked={filters.sharing} onChange={(e) => set({ sharing: e.target.checked })} className="size-4 shrink-0 accent-[rgb(var(--c-accent))]" />
          Only scans with an active share link
        </label>
      </Section>
      {groups.length > 0 && (
        <Section title="Group">
          <select aria-label="Group" value={filters.group} onChange={(e) => set({ group: e.target.value })} className={select}>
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
      <Section title="Sort">
        {SORTS.map(([value, label]) => (
          <Radio key={value} name="library-sort" checked={filters.sort === value} onChange={() => set({ sort: value })}>
            {label}
          </Radio>
        ))}
      </Section>
    </div>
  );
  const chips = activeChips(filters, set, setTyped, groups);

  return (
    <>
      <div className="flex items-center gap-2 sm:gap-3">
        <Input
          type="search"
          aria-label="Search names, websites, or URLs"
          icon={<Search size={14} aria-hidden />}
          value={typed}
          onValueChange={setTyped}
          placeholder="Search names, websites, or URLs"
          className="h-11 min-w-0 flex-1 text-sm sm:h-10"
          style={{ maxWidth: "none" }}
        />
        <FiltersControl phone={phone} chips={chips} renderBody={panel} />
      </div>
      {chips.length > 0 && (
        <ChipRow
          chips={chips}
          onClearAll={() => {
            setTyped("");
            setFilters(emptyFilters);
            setLimit(PAGE);
          }}
        />
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="min-h-5">
          <Status status={status} />
          {view.stale && (
            <p role="alert" className="text-sm text-danger">
              {view.stale}
            </p>
          )}
        </div>
        <Button id="new-group" type="button" onClick={() => setDialog({ kind: "group" })}>
          <FolderPlus size={14} aria-hidden /> New group
        </Button>
      </div>

      <div className={`mt-4 space-y-8 transition-opacity ${busy ? "opacity-60" : ""}`} aria-busy={busy}>
        {saved === 0 ? (
          <Notice
            action={
              <a href="/" className={button}>
                Scan a page
              </a>
            }
          >
            Nothing saved yet. Scans you make while signed in are kept here.
          </Notice>
        ) : total === 0 ? (
          <Notice
            action={
              <Button
                type="button"
                onClick={() => {
                  setTyped("");
                  setFilters(emptyFilters);
                }}
              >
                Clear all
              </Button>
            }
          >
            No saved scans match.
          </Notice>
        ) : null}

        {sections.map((section) => {
          const expanded = open[section.id] !== false;
          return (
            <section key={section.id} aria-labelledby={`sec-${section.id}`}>
              {section.named && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={`body-${section.id}`}
                    onClick={() => setOpen((o) => ({ ...o, [section.id]: !expanded }))}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <ChevronDown size={16} aria-hidden className={`shrink-0 text-faint transition-transform motion-reduce:transition-none ${expanded ? "" : "-rotate-90"}`} />
                    <h2 id={`sec-${section.id}`} className="truncate font-display text-base font-semibold tracking-tight text-ink">
                      {section.name}
                    </h2>
                  </button>
                  {section.group && (
                    <Menu
                      aria-label={`Group actions for ${section.name}`}
                      items={[
                        { label: "Rename group", icon: <Pencil size={14} aria-hidden />, onSelect: () => setDialog({ kind: "group", group: section.group }) },
                        "separator",
                        { label: "Delete group", icon: <Trash2 size={14} aria-hidden />, onSelect: () => removeGroup(section.group) },
                      ]}
                    />
                  )}
                </div>
              )}
              <div id={`body-${section.id}`} hidden={!expanded} className={section.named ? "mt-2" : ""}>
                {section.rows.length === 0 ? (
                  <p className="px-1 py-3 text-sm text-muted">No scans in this group yet. Use Move to group on any scan.</p>
                ) : (
                  <div className="win">
                    <ul className="divide-y divide-border/60">
                      {section.rows.map((row) => (
                        <ScanRow key={row.id} row={row} onDialog={setDialog} onDelete={() => remove(row)} />
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </section>
          );
        })}

        {items.length < total && (
          <div className="text-center">
            <Button type="button" onClick={() => setLimit((n) => n + PAGE)} disabled={busy}>
              Show more
            </Button>
            <p className="mt-2 text-xs text-muted">
              Showing {items.length} of {total}
            </p>
          </div>
        )}
      </div>

      {confirmDialog}
      {dialog?.kind === "rename" && (
        <TextDialog
          title="Rename scan"
          label="Name"
          help="Only you see this name. Leave it empty to use the website address."
          initial={dialog.row.name ?? ""}
          confirm="Save name"
          optional
          onClose={() => setDialog(null)}
          returnTo={dialog.row.id}
          onSubmit={(name) => act(() => api.updateScan(dialog.row.id, { name: name || null }), "Name saved.")}
        />
      )}
      {dialog?.kind === "group" && (
        <TextDialog
          title={dialog.group ? "Rename group" : "New group"}
          label="Group name"
          initial={dialog.group?.name ?? ""}
          confirm={dialog.group ? "Save name" : "Create group"}
          limit={40}
          returnTo={dialog.group ? undefined : "new-group"}
          onClose={() => setDialog(null)}
          onSubmit={(name) => act(() => (dialog.group ? api.renameGroup(dialog.group.id, name) : api.createGroup(name)), dialog.group ? "Group renamed." : "Group created.")}
        />
      )}
      {dialog?.kind === "move" && (
        <MoveDialog
          row={dialog.row}
          groups={groups}
          onClose={() => setDialog(null)}
          returnTo={dialog.row.id}
          onMove={(groupId) => act(() => api.updateScan(dialog.row.id, { groupId }), groupId ? "Moved to the group." : "Moved to Ungrouped.")}
          onCreate={(name) =>
            act(async () => {
              const g = await api.createGroup(name);
              await api.updateScan(dialog.row.id, { groupId: g.id });
            }, `Moved to the new group "${name}".`)
          }
        />
      )}
      {dialog?.kind === "share" && (
        <ShareLoader row={dialog.row} me={me} onClose={() => setDialog(null)}
          returnTo={dialog.row.id} />
      )}
    </>
  );
}

// Ungrouped first, then the groups (the server already ordered the scans the same way).
// Only when there are groups do sections get headings; empty groups show only while nothing is filtered.
function buildSections(items, groups, filtersOn) {
  const byGroup = new Map();
  for (const r of items) byGroup.set(r.groupId ?? "none", [...(byGroup.get(r.groupId ?? "none") ?? []), r]);
  const named = groups.length > 0;
  const out = [];
  if (byGroup.has("none") || (!named && out.length === 0)) out.push({ id: "none", name: "Ungrouped", named, rows: byGroup.get("none") ?? [] });
  for (const g of groups) {
    const rows = byGroup.get(g.id) ?? [];
    if (rows.length || !filtersOn) out.push({ id: g.id, name: g.name, named: true, group: g, rows });
  }
  return out.filter((s) => s.rows.length || s.group);
}

function ScanRow({ row, onDialog, onDelete }) {
  const title = titleOf(row);
  const live = row.shares;
  const meta = "items-center py-1 text-sm sm:min-h-11 sm:py-0";
  return (
    <li data-row={row.id} className="p-4 transition-colors hover:bg-wash/5 focus-within:bg-wash/5 sm:p-6">
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6">
        <h3 className="flex min-h-11 min-w-0 items-center text-base font-semibold text-ink sm:col-start-1 sm:row-start-1">
          <span className="truncate" title={title}>
            {title}
          </span>
        </h3>
        <div className="mt-2 flex items-center gap-2 sm:col-start-2 sm:row-start-1 sm:mt-0 sm:justify-end">
          <a href={`/?scan=${encodeURIComponent(row.id)}`} className="inline-flex h-11 fine:h-10 min-w-32 flex-1 items-center justify-center gap-1.5 rounded-md border border-strong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-raised sm:flex-none">
            Open report
          </a>
          <Menu
            aria-label={`More actions for ${title}`}
            items={[
              { label: "Rename scan", icon: <Pencil size={14} aria-hidden />, onSelect: () => (focusMenu(row.id), onDialog({ kind: "rename", row })) },
              { label: "Move to group", icon: <FolderInput size={14} aria-hidden />, onSelect: () => (focusMenu(row.id), onDialog({ kind: "move", row })) },
              { label: "Share this scan", icon: <Share2 size={14} aria-hidden />, onSelect: () => (focusMenu(row.id), onDialog({ kind: "share", row })) },
              ...(live ? [{ label: "Manage share links", icon: <Link2 size={14} aria-hidden />, onSelect: () => (window.location.href = `/shares?scan=${encodeURIComponent(row.id)}`) }] : []),
              ...(safeHref(row.url) ? [{ label: "Visit original website", icon: <ExternalLink size={14} aria-hidden />, onSelect: () => window.open(row.url, "_blank", "noopener,noreferrer") }] : []),
              "separator",
              { label: "Delete saved scan", icon: <Trash2 size={14} aria-hidden />, onSelect: onDelete },
            ]}
          />
        </div>
        <p className={`${meta} flex min-w-0 font-mono text-xs text-muted sm:col-start-1 sm:row-start-2`}>
          <span className="truncate" title={row.url}>
            {trimUrl(row.url)}
          </span>
        </p>
        <p className={`${meta} flex text-muted sm:col-start-2 sm:row-start-2 sm:justify-end`} title={formatDate(row.capturedAt)}>
          Scanned {relativeAgo(row.capturedAt)}
        </p>
        <p className={`${meta} ${live > 0 ? "flex" : "hidden sm:flex"} sm:col-start-1 sm:row-start-3`}>
          {live > 0 && (
            <a href={`/shares?scan=${encodeURIComponent(row.id)}`} className="inline-flex min-h-11 items-center text-accent underline underline-offset-2 hover:text-accent-hover">
              {live} active share {live === 1 ? "link" : "links"}
            </a>
          )}
        </p>
        <p className={`${meta} flex text-muted sm:col-start-2 sm:row-start-3 sm:justify-end`} title={formatDate(row.expiresAt)}>
          Auto-deletes {timeLeft(row.expiresAt)}
        </p>
      </div>
    </li>
  );
}

// A one-field dialog: rename a scan, name or rename a group.
function TextDialog({ title, label, help, initial, confirm, optional = false, limit = 80, onSubmit, onClose, returnTo }) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const problem = nameProblem(text, { optional, limit });
  const changed = text.trim() !== initial.trim();

  async function submit(e) {
    e.preventDefault();
    if (problem || saving || !changed) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(text.trim());
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content ref={enter} aria-describedby={help ? `${id}-help` : undefined} onCloseAutoFocus={(e) => (e.preventDefault(), giveBack(returnTo))} className={`${dialogClass} focus:outline-none`}>
          <form onSubmit={submit} className="space-y-4 p-5">
            <Dialog.Title className="font-display text-lg font-semibold text-ink">{title}</Dialog.Title>
            <div className="space-y-2">
              <label htmlFor={id} className="text-sm font-medium text-ink">
                {label}
              </label>
              <Input
                id={id}
                value={text}
                onValueChange={setText}
                maxLength={limit * 2}
                aria-invalid={problem && text ? true : undefined}
                aria-describedby={[help && `${id}-help`, error && `${id}-err`].filter(Boolean).join(" ") || undefined}
                style={{ maxWidth: "none" }}
              />
              {help && (
                <p id={`${id}-help`} className="text-sm text-muted">
                  {help}
                </p>
              )}
              {problem && text && <p className="text-sm text-danger">{problem}</p>}
              {error && (
                <p id={`${id}-err`} role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Dialog.Close asChild>
                <Button type="button">Cancel</Button>
              </Dialog.Close>
              <Button type="submit" variant="filled" disabled={Boolean(problem) || !changed || saving}>
                {saving ? "Saving…" : confirm}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// Move one scan to a group, to Ungrouped, or to a new group.
function MoveDialog({ row, groups, onMove, onCreate, onClose, returnTo }) {
  const [choice, setChoice] = useState(row.groupId ?? "none");
  const [name, setName] = useState("");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const creating = choice === "new";
  const problem = creating ? nameProblem(name, { limit: 40 }) : null;
  const changed = creating || choice !== (row.groupId ?? "none");

  async function submit(e) {
    e.preventDefault();
    if (problem || saving || !changed) return;
    setSaving(true);
    setError(null);
    try {
      await (creating ? onCreate(name.trim()) : onMove(choice === "none" ? null : choice));
      onClose();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const options = [["none", "Ungrouped"], ...groups.map((g) => [g.id, g.name]), ["new", "New group…"]];
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={overlayClass} />
        <Dialog.Content ref={enter} aria-describedby={undefined} onCloseAutoFocus={(e) => (e.preventDefault(), giveBack(returnTo))} className={`${dialogClass} focus:outline-none`}>
          <form onSubmit={submit} className="space-y-4 p-5">
            <Dialog.Title className="font-display text-lg font-semibold text-ink">Move to group</Dialog.Title>
            <p className="truncate text-sm text-muted">{titleOf(row)}</p>
            <fieldset className="space-y-1">
              <legend className="sr-only">Group</legend>
              {options.map(([value, label]) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-sm text-ink hover:bg-wash/5 fine:min-h-9">
                  <input type="radio" name={`${id}-group`} value={value} checked={choice === value} onChange={() => setChoice(value)} className="size-4 shrink-0 accent-[rgb(var(--c-accent))]" />
                  <span className="truncate">{label}</span>
                </label>
              ))}
            </fieldset>
            {creating && (
              <div className="space-y-2">
                <label htmlFor={`${id}-new`} className="text-sm font-medium text-ink">
                  Group name
                </label>
                <Input id={`${id}-new`} autoFocus value={name} onValueChange={setName} style={{ maxWidth: "none" }} />
                {problem && name && <p className="text-sm text-danger">{problem}</p>}
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Dialog.Close asChild>
                <Button type="button">Cancel</Button>
              </Dialog.Close>
              <Button type="submit" variant="filled" disabled={Boolean(problem) || (creating && !name.trim()) || !changed || saving}>
                {saving ? "Moving…" : "Move"}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// The share dialog needs only the scan's id, deletion date and whether a screenshot was kept: the list has them.
function ShareLoader({ row, me, onClose, returnTo }) {
  return <ShareDialog scan={{ id: row.id, expiresAt: row.expiresAt, screenshot: row.hasScreenshot }} me={me} open onOpenChange={(o) => !o && onClose()} onCloseFocus={() => giveBack(returnTo)} />;
}

const dayText = (iso) => new Date(`${iso}T00:00`).toLocaleDateString(undefined, { dateStyle: "medium" });

// The applied filters as removable chips; sort shows only when it is not the default.
function activeChips(f, set, setTyped, groups = []) {
  const chips = [];
  if (f.q) chips.push({ key: "q", icon: Search, text: `Search: ${f.q}`, clear: () => (setTyped(""), set({ q: "" })) });
  if (f.host) chips.push({ key: "host", icon: Globe, text: f.host, clear: () => set({ host: "" }) });
  if (f.group) chips.push({ key: "group", icon: FolderOpen, text: f.group === "none" ? "Ungrouped" : (groups.find((g) => g.id === f.group)?.name ?? "Group"), clear: () => set({ group: "" }) });
  if (f.sharing) chips.push({ key: "sharing", icon: Link2, text: "Active sharing", clear: () => set({ sharing: false }) });
  if (f.from) chips.push({ key: "from", icon: Calendar, text: `From ${dayText(f.from)}`, clear: () => set({ from: "" }) });
  if (f.to) chips.push({ key: "to", icon: Calendar, text: `To ${dayText(f.to)}`, clear: () => set({ to: "" }) });
  if (f.sort !== "newest") chips.push({ key: "sort", icon: ArrowUpDown, text: SORTS.find(([v]) => v === f.sort)?.[1] ?? f.sort, clear: () => set({ sort: "newest" }) });
  return chips;
}
