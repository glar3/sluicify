// Pure rules for the settings forms (no React), so they can be tested on their own.

// Which preset a typed number matches: the preset's value as a string, or "custom".
// Only an exact whole-number match counts ("060" and "60.0" are custom until they are real 60s).
export function presetKey(raw, presets) {
  const text = String(raw).trim();
  if (!/^\d+$/.test(text) || String(Number(text)) !== text) return "custom";
  return presets.find(([value]) => String(value) === text) ? text : "custom";
}

// null when `raw` is a whole number from min to max, otherwise the sentence to show.
export function wholeNumberProblem(raw, min, max, what = "a number") {
  const text = String(raw).trim();
  if (text === "") return `Enter ${what}.`;
  if (!/^\d+$/.test(text)) return `Use a whole number from ${min} to ${max}.`;
  const n = Number(text);
  if (n < min || n > max) return `Use a whole number from ${min} to ${max}.`;
  return null;
}

// "1440 minutes" for the range note: 1 day, 2 hours, 90 minutes.
export const rangeNote = (min, max, unit) => `Allowed: ${min} to ${max} ${unit}.`;

// The same shape of check the server makes on display names, so most mistakes show before saving.
// The server stays authoritative (it also refuses reserved and look-alike names).
export function nameProblem(raw) {
  const name = String(raw).normalize("NFKC").replace(/\s+/g, " ").trim();
  const length = [...name].length;
  if (length < 2 || length > 40) return "Names are 2 to 40 characters.";
  if (!/^[\p{L}\p{M}\p{N} .'_-]+$/u.test(name)) return "Use letters, numbers, spaces and . ' _ - only.";
  if (/\.\p{L}{2,}/u.test(name)) return "Names can't look like web addresses.";
  return null;
}

// What a form should offer: a change exists, it is valid, and nothing is being sent.
export const canSave = ({ dirty, problems, saving }) => dirty && !saving && problems.every((p) => !p);

// Sharing defaults: only send what changed, and never more than the person edited.
export function sharingPatch(base, draft) {
  const settings = {};
  const prefs = {};
  if (draft.hours !== base.hours) settings.shareHours = Number(draft.hours);
  if (draft.screenshot !== base.screenshot) prefs.shareScreenshot = draft.screenshot;
  if (draft.showName !== base.showName) prefs.shareShowName = draft.showName;
  return { settings, prefs };
}
