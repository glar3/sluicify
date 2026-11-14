// Consent management platforms (the cookie-banner tools), recognised by the
// hosts they load from. Domain (matched with subdomains) -> product name.
export const CONSENT_TOOLS = {
  "cookielaw.org": "OneTrust",
  "onetrust.com": "OneTrust",
  "onetrust.io": "OneTrust",
  "cookiebot.com": "Cookiebot",
  "privacy-center.org": "Didomi",
  "privacy-mgmt.com": "Sourcepoint",
  "sourcepoint.mgr.consensu.org": "Sourcepoint",
  "quantcast.mgr.consensu.org": "Quantcast Choice",
  "cmp.quantcast.com": "Quantcast Choice",
  "cmp.inmobi.com": "InMobi Choice",
  "usercentrics.eu": "Usercentrics",
  "trustarc.com": "TrustArc",
  "cdn-cookieyes.com": "CookieYes",
  "cmp.osano.com": "Osano",
  "termly.io": "Termly",
  "iubenda.com": "iubenda",
  "consentmanager.net": "consentmanager",
  "cookiehub.eu": "CookieHub",
  "cookie-script.com": "Cookie-Script",
  "fundingchoicesmessages.google.com": "Google consent banner",
};

export function consentToolFor(hostname) {
  for (const [domain, name] of Object.entries(CONSENT_TOOLS)) {
    if (hostname === domain || hostname.endsWith("." + domain)) return name;
  }
  return null;
}

// Big sites often serve the consent tool from their own subdomain
// (sourcepoint.theguardian.com, cmp.lemonde.fr), so also match by URL shape.
const URL_PATTERNS = [
  [/^https?:\/\/sourcepoint\.|\/wrapper\/v2\/(messages|meta-data)|\/consent\/tcfv2\//i, "Sourcepoint"],
  [/otSDKStub|otBannerSdk|\/consent\/[0-9a-f-]{36}\//i, "OneTrust"],
  [/^https?:\/\/(cmp|consent)\.[^/]+\//i, "Self-hosted"],
];

// The first consent tool the page loaded, or null if we didn't recognise one.
export function detectConsentTool(entries) {
  for (const e of entries) {
    try {
      const name = consentToolFor(new URL(e.url).hostname);
      if (name) return name;
    } catch {
      // not a parseable URL (data:, blob:)
    }
  }
  for (const [pattern, name] of URL_PATTERNS) {
    if (entries.some((e) => pattern.test(e.url))) return name;
  }
  return null;
}
