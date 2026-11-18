import { tx } from "../db/db.js";
import { newId } from "./scans.js";

export const MAX_GROUPS = 30;
export const MAX_NAME = 80;
export const MAX_GROUP_NAME = 40;

const clean = (raw) => String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
// Letters, numbers, punctuation and spaces; no control or invisible formatting characters.
const BAD = /[\p{C}\p{Zl}\p{Zp}]/u;

// null means "no custom name" (the site's address is the title). Returns { value } or { error }.
export function parseScanName(raw) {
  if (raw === null) return { value: null };
  if (typeof raw !== "string") return { error: "A name is text, or null to remove it." };
  const name = clean(raw);
  if (!name) return { value: null };
  if (name.length > MAX_NAME) return { error: `Names are up to ${MAX_NAME} characters.` };
  if (BAD.test(name)) return { error: "Names can't contain control characters." };
  return { value: name };
}

export function parseGroupName(raw) {
  if (typeof raw !== "string") return { error: "Give the group a name." };
  const name = clean(raw);
  if (!name) return { error: "Give the group a name." };
  if ([...name].length > MAX_GROUP_NAME) return { error: `Group names are up to ${MAX_GROUP_NAME} characters.` };
  if (BAD.test(name)) return { error: "Names can't contain control characters." };
  return { value: name };
}

// ---- Groups ---------------------------------------------------------------

export const listGroups = (db, userId) =>
  db.prepare("SELECT id, name FROM scan_groups WHERE user_id = ? ORDER BY lower(name)").all(userId);

export function createGroup(db, userId, name, now) {
  return tx(db, () => {
    const { n } = db.prepare("SELECT count(*) n FROM scan_groups WHERE user_id = ?").get(userId);
    if (n >= MAX_GROUPS) return { refused: "full" };
    if (db.prepare("SELECT 1 FROM scan_groups WHERE user_id = ? AND lower(name) = lower(?)").get(userId, name)) return { refused: "taken" };
    const id = newId();
    db.prepare("INSERT INTO scan_groups (id, user_id, name, created_at) VALUES (?, ?, ?, ?)").run(id, userId, name, now);
    return { id, name };
  });
}

export function renameGroup(db, userId, id, name) {
  return tx(db, () => {
    if (!db.prepare("SELECT 1 FROM scan_groups WHERE id = ? AND user_id = ?").get(id, userId)) return { refused: "missing" };
    if (db.prepare("SELECT 1 FROM scan_groups WHERE user_id = ? AND lower(name) = lower(?) AND id <> ?").get(userId, name, id)) return { refused: "taken" };
    db.prepare("UPDATE scan_groups SET name = ? WHERE id = ? AND user_id = ?").run(name, id, userId);
    return { id, name };
  });
}

// The scans stay (the foreign key sets their group to none). Returns how many were moved.
export function deleteGroup(db, userId, id) {
  return tx(db, () => {
    if (!db.prepare("SELECT 1 FROM scan_groups WHERE id = ? AND user_id = ?").get(id, userId)) return null;
    const { n } = db.prepare("SELECT count(*) n FROM scans WHERE group_id = ? AND user_id = ?").get(id, userId);
    db.prepare("DELETE FROM scan_groups WHERE id = ? AND user_id = ?").run(id, userId);
    return { moved: n };
  });
}

// ---- Naming and filing a scan ----------------------------------------------------

// patch: { name?: string|null, groupId?: string|null }. Only this account's scans and groups.
export function updateScanMeta(db, userId, scanId, patch, now) {
  return tx(db, () => {
    if (!db.prepare("SELECT 1 FROM scans WHERE id = ? AND user_id = ? AND expires_at > ?").get(scanId, userId, now)) return { refused: "scan" };
    if (patch.groupId != null && !db.prepare("SELECT 1 FROM scan_groups WHERE id = ? AND user_id = ?").get(patch.groupId, userId)) {
      return { refused: "group" };
    }
    if ("name" in patch) db.prepare("UPDATE scans SET name = ? WHERE id = ? AND user_id = ?").run(patch.name, scanId, userId);
    if ("groupId" in patch) db.prepare("UPDATE scans SET group_id = ? WHERE id = ? AND user_id = ?").run(patch.groupId, scanId, userId);
    return { ok: true };
  });
}

// ---- The library list -----------------------------------------------------------

export const SORTS = ["newest", "oldest", "name", "expiring"];

// Every live scan's list fields (no snapshot or screenshot, so it stays small; an account holds 100 at most).
export function libraryRows(db, userId, now) {
  return db
    .prepare(
      `SELECT s.id, s.url, s.name, s.group_id, s.captured_at, s.expires_at, s.screenshot IS NOT NULL AS has_screenshot,
              (SELECT count(*) FROM shares h WHERE h.scan_id = s.id AND h.revoked_at IS NULL AND h.expires_at > ?) AS shares
       FROM scans s WHERE s.user_id = ? AND s.expires_at > ?`,
    )
    .all(now, userId, now);
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const title = (r) => r.name ?? hostOf(r.url) ?? r.url;

// Search, filter, order and page the rows. Pure, so it is tested without a database.
// q: text in the name or address. host: exact site. group: a group id or "none".
// sharing: only scans with a live link. from/to: capture time range (ms).
export function queryLibrary(rows, { q = "", host = "", group = "", sharing = false, from = null, to = null, sort = "newest", offset = 0, limit = 30 } = {}, groupOrder = []) {
  const needle = q.trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (needle && !`${r.name ?? ""}\n${r.url}`.toLowerCase().includes(needle)) return false;
    if (host && hostOf(r.url) !== host) return false;
    if (group === "none" ? r.group_id : group && r.group_id !== group) return false;
    if (sharing && !r.shares) return false;
    if (from != null && r.captured_at < from) return false;
    if (to != null && r.captured_at > to) return false;
    return true;
  });
  const order = {
    newest: (a, b) => b.captured_at - a.captured_at,
    oldest: (a, b) => a.captured_at - b.captured_at,
    name: (a, b) => title(a).localeCompare(title(b)) || b.captured_at - a.captured_at,
    expiring: (a, b) => a.expires_at - b.expires_at,
  }[sort] ?? ((a, b) => b.captured_at - a.captured_at);
  // Sections in a fixed order (Ungrouped, then groups as listed in groupOrder), the chosen order inside each.
  const rank = (r) => (r.group_id ? 1 + groupOrder.indexOf(r.group_id) : 0);
  kept.sort((a, b) => rank(a) - rank(b) || order(a, b));
  return { total: kept.length, items: kept.slice(offset, offset + limit) };
}

export const hostsOf = (rows) => [...new Set(rows.map((r) => hostOf(r.url)).filter(Boolean))].sort();
