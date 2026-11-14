import { getDomain } from "tldts";

// Registrable domain via the public suffix list ("bbc.co.uk", not "co.uk").
export const siteOf = (url) => {
  try {
    return getDomain(url) ?? new URL(url).hostname;
  } catch {
    return "";
  }
};
