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
