// Pure rules for the My scans page (no React), tested on their own.
import { hostOf } from "../../lib.js";

export const PAGE = 30;
export const emptyFilters = { q: "", host: "", group: "", sharing: false, from: "", to: "", sort: "newest" };

const dayStart = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
};

// The server query for these filters: empty ones are left out, a date range covers whole local days.
export function queryOf(f, limit = PAGE) {
  return {
    q: f.q.trim(),
    host: f.host,
    group: f.group,
    sharing: f.sharing ? "active" : "",
    from: f.from ? dayStart(f.from) : "",
    to: f.to ? dayStart(f.to) + 24 * 3600_000 - 1 : "",
    sort: f.sort === "newest" ? "" : f.sort,
    offset: 0,
    limit,
  };
}

// The title of a saved scan: the person's own name, else the website.
export const titleOf = (row) => row.name ?? (hostOf(row.url).replace(/^www\./, "") || row.url);

// The same shape of check the server makes (it stays authoritative).
export function nameProblem(raw, { optional = false, limit = 80 } = {}) {
  const text = String(raw).replace(/\s+/g, " ").trim();
  if (!text) return optional ? null : "Give it a name.";
  if ([...text].length > limit) return `Use up to ${limit} characters.`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) return "Use plain text only.";
  return null;
}

// To can't be earlier than From (both are plain YYYY-MM-DD strings, so they compare as text).
export const dateProblem = (from, to) => (from && to && to < from ? "To can't be earlier than From." : null);

// Ungrouped first, then the groups. Headings only appear once there are groups. While anything is
// filtered, empty groups are left out. groupOf reads the group id off a row (scans and links differ).
export function sectionsOf(items, groups, filtersOn, groupOf) {
  const by = new Map();
  for (const r of items) by.set(groupOf(r) ?? "none", [...(by.get(groupOf(r) ?? "none") ?? []), r]);
  const named = groups.length > 0;
  const out = [];
  if (by.has("none") || !named) out.push({ id: "none", name: "Ungrouped", named, rows: by.get("none") ?? [] });
  for (const g of groups) {
    const rows = by.get(g.id) ?? [];
    if (rows.length || !filtersOn) out.push({ id: g.id, name: g.name, named: true, group: g, rows });
  }
  return out.filter((s) => s.rows.length || s.group);
}

// Which empty state to show for a list with nothing in it. `all` is how many exist before any filter.
// A selected group that is the only restriction is a genuinely empty group; any other restriction is "no match".
export function emptyKind({ all, total, filters }) {
  if (total > 0) return null;
  if (all === 0) return "none";
  const { group, q, host, sharing, from, to, scan, status, expires } = { sharing: false, ...filters };
  return group && !q && !host && !sharing && !from && !to && !scan && !status && !expires ? "group" : "match";
}

// ---- Share links -------------------------------------------------------------------------

export const emptyShareFilters = { q: "", scan: "", host: "", group: "", status: "", from: "", to: "", expires: "", sort: "newest" };
export const EXPIRES = { "24h": 24, "7d": 168, "30d": 720 };
export const SHARE_SORTS = [
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
  ["expiring", "Expiring soonest"],
  ["name", "Name A to Z"],
];

// A link's title: its private name, else the scan's own name, else the website.
export const linkTitle = (s) => s.name ?? s.scanName ?? (hostOf(s.scanUrl).replace(/^www\./, "") || "scan");
export const linkHost = (s) => hostOf(s.scanUrl).replace(/^www\./, "");

const DAY = 24 * 3600_000;

// Search, filter and order the owner's links (all in the browser: an account has few). Pure.
export function filterShares(list, f, now) {
  const needle = f.q.trim().toLowerCase();
  const from = f.from ? dayStart(f.from) : null;
  const to = f.to ? dayStart(f.to) + DAY - 1 : null;
  const within = EXPIRES[f.expires] ? EXPIRES[f.expires] * 3600_000 : null;
  const kept = list.filter((s) => {
    if (f.scan && s.scanId !== f.scan) return false;
    if (f.host && linkHost(s) !== f.host) return false;
    if (f.group === "none" ? s.scanGroupId : f.group && s.scanGroupId !== f.group) return false;
    if (f.status && s.status !== f.status) return false;
    if (from != null && s.createdAt < from) return false;
    if (to != null && s.createdAt > to) return false;
    if (within != null && !(s.status === "active" && s.expiresAt - now <= within)) return false;
    if (needle && !`${s.name ?? ""}\n${s.scanName ?? ""}\n${s.scanUrl}\n${s.url ?? ""}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const order = {
    newest: (a, b) => b.createdAt - a.createdAt,
    oldest: (a, b) => a.createdAt - b.createdAt,
    expiring: (a, b) => (a.status === "active" ? a.expiresAt : Infinity) - (b.status === "active" ? b.expiresAt : Infinity) || b.createdAt - a.createdAt,
    name: (a, b) => linkTitle(a).localeCompare(linkTitle(b)) || b.createdAt - a.createdAt,
  }[f.sort] ?? ((a, b) => b.createdAt - a.createdAt);
  return kept.toSorted(order);
}
