import { siteOf } from "./site.js";
import { detectConsentTool } from "./consent.js";

// The report card: a 0-100 score, an A-F grade and plain-English reasons.
// Everything starts at 100 and loses points; `breakdown` lists every deduction
// so the UI can show exactly how a grade was reached.

export const GRADES = [
  [90, "A", "Clean"],
  [75, "B", "Light tracking"],
  [60, "C", "Some tracking"],
  [40, "D", "Heavy tracking"],
  [0, "F", "Very heavy tracking"],
];

const MB = 1024 * 1024;

// Points lost per signal. Kept here, in one place, so tuning is one edit.
const trackerPoints = (n) => (n === 0 ? 0 : Math.min(40, 12 + 7 * (n - 1)));
const sitePoints = (n) => Math.min(25, Math.max(0, n - 3) * 2.5); // a few CDNs/font hosts are normal
const cookiePoints = (n) => Math.min(15, n * 3); // third-party cookies follow you between sites
const weightPoints = (bytes) => (bytes > 10 * MB ? 10 : bytes > 5 * MB ? 5 : 0);

const lose = (n) => (n ? -n : 0); // avoid -0 in the breakdown

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

function listNames(names) {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < MB) return `${Math.round(n / 1024)} KB`;
  return `${(n / MB).toFixed(1)} MB`;
}

// Same rule as the web client: cancelled requests (ERR_ABORTED) are normal.
function isProblem(e) {
  if (e.blocked) return true;
  if (e.status == null) return Boolean(e.error) && !e.error.includes("ERR_ABORTED");
  return e.status >= 400;
}

export function gradePage(entries, cookies = []) {
  const trackers = [...new Set(entries.map((e) => e.tracker).filter(Boolean))];
  const sites = new Set(
    entries.filter((e) => e.thirdParty && /^https?:/i.test(e.url)).map((e) => siteOf(e.url)).filter(Boolean),
  );
  const bytes = entries.reduce((sum, e) => sum + (e.size ?? 0), 0);
  const problems = entries.filter(isProblem).length;
  const consentTool = detectConsentTool(entries);
  const thirdPartyCookies = cookies.filter((c) => c.thirdParty).length;

  const breakdown = [
    {
      key: "trackers",
      label: "Trackers",
      points: lose(trackerPoints(trackers.length)),
      rule: "12 for the first tracker, 7 for each one after, up to 40",
    },
    {
      key: "thirdParty",
      label: "Other sites",
      points: lose(sitePoints(sites.size)),
      rule: "2.5 for each other site after the first 3, up to 25",
    },
    {
      key: "cookies",
      label: "Third-party cookies",
      points: lose(cookiePoints(thirdPartyCookies)),
      rule: "3 for each cookie set by another site, up to 15",
    },
    {
      key: "size",
      label: "Page weight",
      points: lose(weightPoints(bytes)),
      rule: "5 over 5 MB, 10 over 10 MB",
    },
  ];

  const score = Math.max(0, Math.round(100 + breakdown.reduce((sum, b) => sum + b.points, 0)));
  const [, grade, label] = GRADES.find(([min]) => score >= min);

  const reasons = [
    trackerReason(trackers, consentTool),
    sites.size
      ? {
          key: "thirdParty",
          tone: sites.size > 3 ? "bad" : "neutral",
          text: `Loads from ${plural(sites.size, "other site")}`,
        }
      : { key: "thirdParty", tone: "good", text: "Everything comes from the site itself" },
  ];
  reasons.push(cookieReason(cookies.length, thirdPartyCookies));
  if (bytes > 0) {
    reasons.push({ key: "size", tone: weightPoints(bytes) ? "bad" : "neutral", text: `${formatBytes(bytes)} downloaded` });
  }
  if (problems) {
    reasons.push({ key: "problems", tone: "neutral", text: `${plural(problems, "request")} failed or blocked` });
  }

  return {
    grade,
    label,
    score,
    reasons,
    breakdown,
    counts: {
      trackers: trackers.length,
      thirdPartySites: sites.size,
      cookies: cookies.length,
      thirdPartyCookies,
      bytes,
      problems,
    },
    trackers,
    // Sluicify's browser never answers cookie banners, so every tracker it
    // recorded loaded before any consent was given.
    consent: { tool: consentTool, trackersBeforeConsent: trackers.length },
  };
}

function cookieReason(total, thirdParty) {
  if (total === 0) return { key: "cookies", tone: "good", text: "Set no cookies" };
  const text = thirdParty
    ? `Set ${plural(total, "cookie")}, ${thirdParty} by other sites`
    : `Set ${plural(total, "cookie")}, all its own`;
  return { key: "cookies", tone: thirdParty ? "bad" : "neutral", text };
}

function trackerReason(trackers, consentTool) {
  const n = trackers.length;
  if (n === 0) {
    return consentTool
      ? { key: "trackers", tone: "good", text: `Waited for consent before tracking (${consentTool})` }
      : { key: "trackers", tone: "good", text: "No known trackers" };
  }
  const who = listNames(trackers);
  return consentTool
    ? { key: "trackers", tone: "bad", text: `${plural(n, "tracker")} loaded before you answered the cookie banner: ${who}` }
    : { key: "trackers", tone: "bad", text: `${plural(n, "tracker")} loaded before you agreed to anything: ${who}` };
}
