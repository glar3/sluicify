// Redacted copies of addresses. Mirrors publicUrl in
// server/src/analysis/publicSnapshot.js (keep the SECRETISH list in sync);
// import-free so a server test can check the two agree.

const SECRETISH = [
  /^[0-9a-f]{16,}$/i,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^eyJ[\w-]*\.[\w-]*/,
  /@/,
  /^(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{20,}$/i,
];
const secretish = (s) => SECRETISH.some((r) => r.test(s));
const ID_PARAMS = /^(uid|cid|sid|tid|_ga|gclid|fbclid|msclkid)$/i;

const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// Scheme, host and path only; secret-looking host labels and path segments
// are replaced. Returns null for anything that is not a web, data or blob address.
export function shareableUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") return url.protocol;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname
    .split(".")
    .map((label) => (secretish(label) ? "redacted" : label))
    .join(".");
  const path = url.pathname
    .split("/")
    .map((seg) => {
      try {
        return secretish(decodeURIComponent(seg)) ? ":redacted" : seg;
      } catch {
        return ":redacted";
      }
    })
    .join("/");
  const port = url.port ? `:${url.port}` : "";
  return `${url.protocol}//${host}${port}${path}`.slice(0, 500);
}

// Short reasons a copied address may carry identifiers. Empty when it looks safe.
export function riskyParts(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return [];
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return [];
  const reasons = [];
  for (const [k, v] of url.searchParams) {
    if (v === "[redacted]") reasons.push("some values are already hidden, so it won't work as pasted");
    else if (v && ID_PARAMS.test(k)) reasons.push(`the ${k} value can identify a visitor`);
    else if (v && secretish(v)) reasons.push(`the ${k} value looks like a key`);
  }
  if (url.pathname.split("/").some((seg) => secretish(decode(seg)))) reasons.push("the path has a signed or key-like part");
  return [...new Set(reasons)];
}
