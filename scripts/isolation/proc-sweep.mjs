// Runs INSIDE the scanner container. Looks at every process and prints one JSON document:
//   chromium: one entry per Chromium process (type, seccomp mode, no_new_privs, uid, effective caps,
//             whether it has --no-sandbox, and which of the given marker strings its environment or command line holds)
//   holders:  every process (any program) that holds a marker string, so the sweep itself is proven able to see one
// Usage: node - MARKER1 MARKER2 ...   (markers are FAKE values the test planted; they are never real secrets)
import { readFileSync, readdirSync, readlinkSync } from "node:fs";

const markers = process.argv.slice(2);
const link = (p) => {
  try {
    return readlinkSync(p);
  } catch {
    return null;
  }
};
const ownUserNs = link("/proc/self/ns/user");
const rd = (p, enc = "latin1") => {
  try {
    return readFileSync(p, enc);
  } catch {
    return "";
  }
};
const chromium = [];
const holders = [];
for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
  if (Number(pid) === process.pid) continue;
  const cmdRaw = rd(`/proc/${pid}/cmdline`);
  const cmd = cmdRaw.replace(/\0/g, " ");
  const env = rd(`/proc/${pid}/environ`);
  const held = markers.filter((m) => env.includes(m) || cmd.includes(m));
  const status = rd(`/proc/${pid}/status`, "utf8");
  const field = (k) => new RegExp(`^${k}:[ 	]+(.*)$`, "m").exec(status)?.[1]?.trim();
  const prog = cmdRaw.split("\0")[0];
  if (held.length) holders.push({ pid, prog, held });
  if (/^[^\0 ]*(chrom|headless_shell)/i.test(cmdRaw)) {
    chromium.push({
      pid,
      type: /--type=([\w-]+)/.exec(cmd)?.[1] ?? "browser",
      seccomp: Number(field("Seccomp")),
      noNewPrivs: Number(field("NoNewPrivs")),
      uid: Number(field("Uid")?.split(/\s+/)[0]),
      capEff: field("CapEff"),
      // The sandbox puts its helpers in a child user namespace, where they hold capabilities that only
      // mean something inside it. Processes still in the container's own namespace must have none.
      ownUserNs: link(`/proc/${pid}/ns/user`) === ownUserNs,
      noSandboxFlag: cmd.includes("--no-sandbox"),
      held,
    });
  }
}
console.log(JSON.stringify({ chromium, holders }));
