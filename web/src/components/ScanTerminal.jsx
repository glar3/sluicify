const LINES = [
  "→ validating URL scheme…",
  "→ DNS lookup + SSRF checks…",
  "→ launching headless Chromium…",
  "→ capturing network requests…",
  "→ categorising + redacting…",
];

export function ScanTerminal() {
  return (
    <div className="font-mono text-xs text-zinc-500 space-y-1.5 p-4 border border-[#1c1c22] rounded-md bg-[#0c0c0e]">
      {LINES.map((line, i) => (
        <div
          key={i}
          className="animate-pulse"
          style={{ animationDelay: `${i * 180}ms` }}
        >
          {line}
        </div>
      ))}
    </div>
  );
}
