import { useCallback, useEffect, useId, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowUpDown, Calendar, ExternalLink, FolderInput, FolderOpen, FolderPlus, Globe, Link2, Pencil, Search, Share2, Trash2 } from "lucide-react";
import { Button, Input } from "glisse";
import { ActionMenu } from "../ActionMenu.jsx";
import { api } from "../../api.js";
import { dropLocal, formatDate, partitionOf, relativeAgo, safeHref, timeLeft, trimUrl } from "../../lib.js";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import { dialogClass, enter, overlayClass, useConfirm } from "../settings/ui.jsx";
import { Radio, Section } from "../Toolbar.jsx";
import { LoadError, Spinner, Status, button, focusMenu, giveBack } from "./shared.jsx";
import { ShareDialog } from "../ShareDialog.jsx";
import { PAGE, dateProblem, emptyFilters, emptyKind, nameProblem, queryOf, sectionsOf, titleOf } from "./libraryLogic.js";
import { DateRange, EmptyState, LibraryRow, LibrarySection, LibraryToolbar, PageHeader, TextDialog, selectClass } from "./libraryUi.jsx";

const SORTS = [
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
  ["name", "Name A to Z"],
  ["expiring", "Deleting soonest"],
];

export function LibraryPage({ me, title }) {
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

  if (view.status === "loading" || view.status === "error") {
    return (
      <>
        <PageHeader title={title} />
        {view.status === "loading" ? <Spinner /> : <LoadError error={view.error} reload={() => reload()} />}
      </>
    );
  }

  const { items, total, saved, groups, hosts } = view.data;
  const empty = emptyKind({ all: saved, total, filters });
  const sections = empty === "none" ? [] : sectionsOf(items, groups, filtersOn, (r) => r.groupId);
  const clearAll = () => {
    setTyped("");
    setFilters(emptyFilters);
    setLimit(PAGE);
  };
  const rangeBad = Boolean(dateProblem(filters.from, filters.to));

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
      <Section title="Scanned">
        <DateRange from={filters.from} to={filters.to} onFrom={(from) => set({ from })} onTo={(to) => set({ to })} />
      </Section>
      <Section title="Sharing">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-ink fine:min-h-9">
          <input type="checkbox" data-menu-item checked={filters.sharing} onChange={(e) => set({ sharing: e.target.checked })} className="size-4 shrink-0 accent-[rgb(var(--c-accent))]" />
          Only scans with an active share link
        </label>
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
      <PageHeader
        title={title}
        action={
          <Button id="new-group" type="button" onClick={() => setDialog({ kind: "group" })}>
            <FolderPlus size={14} aria-hidden /> New group
          </Button>
        }
      />
      <LibraryToolbar label="Search names, websites, or URLs" typed={typed} setTyped={setTyped} phone={phone} chips={chips} panel={panel} onClearAll={empty ? undefined : clearAll} />

      <div className="mt-4 min-h-5">
        <Status status={status} />
        {view.stale && (
          <p role="alert" className="text-sm text-danger">
            {view.stale}
          </p>
        )}
      </div>

      <div className={`mt-2 space-y-8 transition-opacity ${busy ? "opacity-60" : ""}`} aria-busy={busy}>
        {empty === "none" && (
          <EmptyState
            title="No saved scans yet"
            action={
              <a href="/" className={button}>
                Scan a website
              </a>
            }
          >
            Completed scans you make while signed in are saved here.
          </EmptyState>
        )}
        {empty === "group" && (
          <EmptyState
            title={filters.group === "none" ? "No ungrouped scans" : `No scans in ${groups.find((g) => g.id === filters.group)?.name ?? "this group"}`}
            action={
              <Button type="button" onClick={() => set({ group: "" })}>
                View all scans
              </Button>
            }
          >
            {filters.group === "none" ? "Every saved scan is in a group." : "Move a saved scan here from its menu."}
          </EmptyState>
        )}
        {empty === "match" && (
          <EmptyState
            title="No scans match your filters"
            action={
              <Button type="button" onClick={clearAll}>
                Clear filters
              </Button>
            }
          >
            {rangeBad ? "The date range is backwards: To is earlier than From." : "Try a different search, or remove a filter."}
          </EmptyState>
        )}

        {sections.map((section) => (
          <LibrarySection
            key={section.id}
            section={section}
            expanded={open[section.id] !== false}
            onToggle={() => setOpen((o) => ({ ...o, [section.id]: o[section.id] === false }))}
            emptyText="No scans in this group yet. Use Move to group on any scan."
            menu={
              section.group && (
                <ActionMenu
                  aria-label={`Group actions for ${section.name}`}
                  items={[
                    { label: "Rename group", icon: <Pencil size={14} aria-hidden />, onSelect: () => setDialog({ kind: "group", group: section.group }) },
                    "separator",
                    { label: "Delete group", destructive: true, icon: <Trash2 size={14} aria-hidden />, onSelect: () => removeGroup(section.group) },
                  ]}
                />
              )
            }
          >
            {section.rows.map((row) => (
              <ScanRow key={row.id} row={row} onDialog={setDialog} onDelete={() => remove(row)} />
            ))}
          </LibrarySection>
        ))}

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

function ScanRow({ row, onDialog, onDelete }) {
  const title = titleOf(row);
  const live = row.shares;
  return (
    <LibraryRow
      rowId={row.id}
      title={title}
      titleHint={title}
      actions={
        <>
          <a href={`/?scan=${encodeURIComponent(row.id)}`} className="inline-flex h-11 fine:h-10 min-w-32 flex-1 items-center justify-center gap-1.5 rounded-md border border-strong bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-raised sm:flex-none">
            Open report
          </a>
          <ActionMenu
            aria-label={`More actions for ${title}`}
            items={[
              { label: "Rename scan", icon: <Pencil size={14} aria-hidden />, onSelect: () => (focusMenu(row.id), onDialog({ kind: "rename", row })) },
              { label: "Move to group", icon: <FolderInput size={14} aria-hidden />, onSelect: () => (focusMenu(row.id), onDialog({ kind: "move", row })) },
              { label: "Share this scan", icon: <Share2 size={14} aria-hidden />, onSelect: () => (focusMenu(row.id), onDialog({ kind: "share", row })) },
              ...(live ? [{ label: "Manage share links", icon: <Link2 size={14} aria-hidden />, onSelect: () => (window.location.href = `/shares?scan=${encodeURIComponent(row.id)}`) }] : []),
              ...(safeHref(row.url) ? [{ label: "Visit original website", icon: <ExternalLink size={14} aria-hidden />, onSelect: () => window.open(row.url, "_blank", "noopener,noreferrer") }] : []),
              "separator",
              { label: "Delete saved scan", destructive: true, icon: <Trash2 size={14} aria-hidden />, onSelect: onDelete },
            ]}
          />
        </>
      }
      line={
        <span className="truncate" title={row.url}>
          {trimUrl(row.url)}
        </span>
      }
      time={<span title={formatDate(row.capturedAt)}>Scanned {relativeAgo(row.capturedAt)}</span>}
      foot={
        live > 0 && (
          <a href={`/shares?scan=${encodeURIComponent(row.id)}`} className="inline-flex min-h-11 items-center text-accent underline underline-offset-2 hover:text-accent-hover">
            {live} active share {live === 1 ? "link" : "links"}
          </a>
        )
      }
      footTime={<span title={formatDate(row.expiresAt)}>Auto-deletes {timeLeft(row.expiresAt)}</span>}
    />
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
                {saving ? "Moving…" : creating ? "Create group and move" : "Move"}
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
