// Best-effort DISPLAY masking for captured response text. Read this before relying on it.
//
// It hides values that look like secrets so that opening a saved file on a shared screen, or copying from it, does not
// disclose them by accident. It is NOT a safety guarantee and never a reason to collect or share sensitive content:
//   - it only recognises shapes it knows (the rules below); anything else passes through untouched;
//   - it misses split or built-up strings ("AK" + "IA..."), encoded values (base64, \u escapes, percent escapes),
//     secrets under names it does not know, short values, and secrets that are not in quotes or after a known name;
//   - it can mask harmless text (hashes, ids) that merely looks like a secret.
// The saved original is unchanged and still sensitive. Masking happens in the browser, on what is shown, and the line
// structure is kept (a masked multi-line block keeps its line count) so line numbers and search results stay meaningful.
//
// Every rule is written without nested or overlapping quantifiers, and the input is length-capped, so no input makes it
// slow (tested with hostile inputs).

export const MAX_MASK_CHARS = 700_000; // beyond this the text is shown masked-by-omission (see maskText)

const KEY_NAMES = "api[_-]?key|apikey|secret|token|password|passwd|auth|authorization|client[_-]?secret|access[_-]?token|refresh[_-]?token|private[_-]?key|session[_-]?id|csrf[_-]?token";

// Each rule: kind (shown to the reader), re (global), and how to replace.
const RULES = [
  { kind: "private key", re: /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]{0,8192}?-----END [A-Z ]{0,30}PRIVATE KEY-----/g },
  { kind: "JWT", re: /\beyJ[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{4,2048}/g },
  { kind: "bearer or basic credential", re: /\b(?:Bearer|Basic)[ \t]{1,4}[A-Za-z0-9._~+/=-]{12,2048}/gi },
  { kind: "AWS access key", re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { kind: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,255}\b|\bgithub_pat_[A-Za-z0-9_]{20,255}\b/g },
  { kind: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,255}\b/g },
  { kind: "Stripe key", re: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,255}\b/g },
  // name = "value" or name: 'value': only the quoted value is masked, the name stays so the code stays readable
  { kind: "secret value", re: new RegExp(`(["'\`]?\\b(?:${KEY_NAMES})\\b["'\`]?[ \\t]{0,4}[:=][ \\t]{0,4})(["'\`])(?!\\[masked: )([^"'\`\\n]{8,512})\\2`, "gi"), keep: 1, quote: 2 },
  { kind: "email address", re: /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,6}\b/g },
  { kind: "long hex string", re: /\b[A-Fa-f0-9]{32,256}\b/g },
];

const newlines = (s) => (s.match(/\n/g) ?? []).length;

// -> { text, count, kinds: { kind: n }, omitted }  (omitted: the text was too long to mask in full, so only a masked head is
// returned and `omitted` says how many characters were left out: nothing unmasked is ever returned from a long input).
export function maskText(input, { max = MAX_MASK_CHARS } = {}) {
  const source = String(input ?? "");
  const omitted = Math.max(0, source.length - max);
  let text = omitted ? source.slice(0, max) : source;
  const kinds = {};
  let count = 0;
  for (const rule of RULES) {
    text = text.replace(rule.re, (...m) => {
      count++;
      kinds[rule.kind] = (kinds[rule.kind] ?? 0) + 1;
      const whole = m[0];
      const mark = `[masked: ${rule.kind}]`;
      if (rule.keep) {
        const q = m[rule.quote];
        return `${m[rule.keep]}${q}${mark}${q}`;
      }
      return mark + "\n".repeat(newlines(whole)); // keep the line count
    });
  }
  if (omitted) text += `\n[${omitted.toLocaleString("en-US")} more characters not shown: too long to mask safely]`;
  return { text, count, kinds, omitted };
}

// "2 values hidden: JWT 1, email address 1" or "nothing recognised"
export function describeMasking({ count, kinds }) {
  if (!count) return "Nothing recognised as a secret (masking is best effort)";
  const parts = Object.entries(kinds).map(([k, n]) => `${k} ${n}`);
  return `${count} value${count === 1 ? "" : "s"} hidden: ${parts.join(", ")}`;
}
