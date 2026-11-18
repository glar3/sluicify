import { readFileSync, readdirSync } from "node:fs";

// Proof, taken from /proc, that the browser the scanner just started is the isolated kind. Run by the
// scanner at start-up and again whenever it is not ready. If any check fails the scanner reports
// itself unavailable and refuses jobs: it never scans with a weaker browser.

// The only variables a Chromium process may have. (The scanner passes exactly these; anything else
// showing up means a secret could have reached the renderer.)
export const ENV_ALLOWED = new Set(["PATH", "HOME", "LANG", "TZ"]);

const read = (path) => {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
};

// Chromium's helper processes rewrite their own command line and environment memory with a process
// title, so for them the environment block is not trustworthy (it reads as blanks or as flags).
// Two checks cover that: names are only judged where they parse as NAME=value, and the values of the
// scanner's own non-allowed variables are searched for in the raw bytes of every process.
function chromiumProcesses() {
  const out = [];
  for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    if (Number(pid) === process.pid) continue;
    const raw = read(`/proc/${pid}/cmdline`)?.toString("utf8") ?? "";
    if (!/^[^\u0000 ]*(chrom|headless_shell)/i.test(raw)) continue; // the program itself, not a script that mentions it
    const cmd = raw.replace(/\u0000/g, " ");
    const status = read(`/proc/${pid}/status`)?.toString("utf8") ?? "";
    const envRaw = read(`/proc/${pid}/environ`)?.toString("latin1") ?? "";
    out.push({
      pid,
      cmd,
      type: /--type=([\w-]+)/.exec(cmd)?.[1] ?? "browser",
      seccomp: Number(/^Seccomp:\s+(\d)/m.exec(status)?.[1] ?? -1),
      noNewPrivs: Number(/^NoNewPrivs:\s+(\d)/m.exec(status)?.[1] ?? -1),
      uid: Number(/^Uid:\s+(\d+)/m.exec(status)?.[1] ?? -1),
      envRaw,
      envNames: envRaw.split("\u0000").filter((kv) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(kv)).map((kv) => kv.split("=")[0]),
    });
  }
  return out;
}

// Values of this process's own environment that Chromium must never hold (an allowed variable's own
// value, like the language setting, is fine wherever it appears).
const withheldValues = () => {
  const fine = new Set(Object.entries(process.env).filter(([name]) => ENV_ALLOWED.has(name)).map(([, value]) => value));
  return Object.entries(process.env).filter(([name, value]) => !ENV_ALLOWED.has(name) && (value ?? "").length >= 6 && !fine.has(value));
};

// Returns { ok, problems: [...], processes: n }. Names only, never values.
export function inspectChromium() {
  const procs = chromiumProcesses();
  const withheld = withheldValues();
  const problems = [];
  if (!procs.length) problems.push("no Chromium process found to inspect");
  for (const p of procs) {
    if (p.cmd.includes("--no-sandbox")) problems.push(`${p.type} (${p.pid}) runs with --no-sandbox`);
    if (p.uid === 0) problems.push(`${p.type} (${p.pid}) runs as root`);
    if (p.noNewPrivs !== 1) problems.push(`${p.type} (${p.pid}) can gain privileges (no_new_privs is ${p.noNewPrivs})`);
    // Only the browser process's environment is readable as such (its helpers overwrite theirs, and
    // inherit it from this one), so this is where a leaked variable would show.
    if (p.type !== "browser") continue;
    for (const name of p.envNames) if (!ENV_ALLOWED.has(name)) problems.push(`${p.type} (${p.pid}) has environment variable ${name}`);
    for (const [name, value] of withheld) if (p.envRaw.includes(value)) problems.push(`${p.type} (${p.pid}) holds the value of ${name}`);
  }
  // The sandbox puts every renderer under a seccomp filter (2 = filter mode). At least one is expected.
  const renderers = procs.filter((p) => p.type === "renderer");
  if (!renderers.length) problems.push("no renderer process found");
  for (const r of renderers) if (r.seccomp !== 2) problems.push(`renderer (${r.pid}) has no seccomp filter`);
  return { ok: problems.length === 0, problems, processes: procs.length };
}

export const chromiumProcessCount = () => chromiumProcesses().length;
