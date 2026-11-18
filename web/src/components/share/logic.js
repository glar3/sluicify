// Pure rules for the share dialogs (no React), tested on their own.
import { wholeNumberProblem } from "../settings/logic.js";

export const MIN_HOURS = 1;
export const MAX_HOURS = 720; // the server's limit: 30 days
const COMMON = [1, 24, 168, 720];

// 1 -> "1 hour", 36 -> "36 hours", 48 -> "2 days"
export function hoursLabel(h) {
  if (h % 24 === 0) return `${h / 24} ${h === 24 ? "day" : "days"}`;
  return `${h} ${h === 1 ? "hour" : "hours"}`;
}

// The dropdown: the common lifetimes, the account's own default if it is something else, then Custom.
// `keep` (the per-link editor) puts "Keep current expiry" first.
export function durationOptions(defaultHours, { keep = null } = {}) {
  const hours = COMMON.includes(defaultHours) || !defaultHours ? COMMON : [...COMMON, defaultHours].toSorted((a, b) => a - b);
  return [
    ...(keep ? [{ value: "keep", label: keep }] : []),
    ...hours.map((h) => ({ value: String(h), label: hoursLabel(h) })),
    { value: "custom", label: "Custom" },
  ];
}

// The choice for a number of hours: a listed one when it matches, else Custom with the number filled in.
export function choiceFor(hours, defaultHours) {
  const listed = durationOptions(defaultHours).some((o) => o.value === String(hours));
  return listed ? { choice: String(hours), custom: String(hours) } : { choice: "custom", custom: String(hours) };
}

// Hours to send, or undefined for "keep" (send nothing), or null when the custom number is not usable yet.
export function hoursOf({ choice, custom }) {
  if (choice === "keep") return undefined;
  if (choice !== "custom") return Number(choice);
  return hoursProblem({ choice, custom }) ? null : Number(custom);
}

export const hoursProblem = ({ choice, custom }) => (choice === "custom" ? wholeNumberProblem(custom, MIN_HOURS, MAX_HOURS, "a number of hours") : null);

// When the link would end if made now, and whether the scan's own deletion date cuts it short.
export function lifetime(hours, scanExpiresAt, now = Date.now()) {
  const requested = now + hours * 3600_000;
  return { endsAt: Math.min(requested, scanExpiresAt), clamped: scanExpiresAt < requested };
}
