import { isAbsolute, relative, resolve } from "node:path";
import { parseFixtureHosts } from "../scanner/captureBoundary.js";

// Settings for the response-text test facility. Off unless BODY_CAPTURE_MODE=synthetic, and "synthetic" cannot be
// switched on by a typo or by half a configuration: every part must be present and valid, or the app refuses to start.
//
//   BODY_CAPTURE_MODE           off (default) | synthetic. Anything else refuses to start.
//   BODY_CAPTURE_FIXTURE_HOSTS  names under the reserved .test domain where capture may run (at most 8). Anything else in
//                               the list refuses to start. The scanner has its own copy of this list.
//   BODY_STORE_DIR              the body store (its own directory, never the data, backup or ledger directory)
//   BODY_KEY_DIR                the key ring (its own directory, never any of the above)
//   BODY_STORE_MAX_MB           the global cap on live body bytes (default 256; not a capacity guarantee)

const whole = (v, fallback) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? Number(v) : fallback);

export function parseBodiesConfig(env = process.env) {
  const requested = String(env.BODY_CAPTURE_MODE ?? "").trim().toLowerCase();
  const { hosts, rejected } = parseFixtureHosts(env.BODY_CAPTURE_FIXTURE_HOSTS);
  return {
    requested,
    mode: requested === "synthetic" ? "synthetic" : "off",
    fixtureHosts: hosts,
    rejectedHosts: rejected,
    storeDir: env.BODY_STORE_DIR || "",
    keyDir: env.BODY_KEY_DIR || "",
    globalMaxBytes: whole(env.BODY_STORE_MAX_MB, 256) * 1024 * 1024,
  };
}

// a is the same place as b, inside it, or contains it
const overlaps = (a, b) => {
  const r = relative(resolve(a), resolve(b));
  const inside = (p) => p === "" || (!p.startsWith("..") && !isAbsolute(p));
  return inside(r) || inside(relative(resolve(b), resolve(a)));
};

// Problems that stop the app from starting. Empty when the facility is off.
export function bodiesProblems(cfg) {
  const b = cfg.bodies;
  if (!b) return [];
  const problems = [];
  if (b.requested && !["off", "synthetic"].includes(b.requested)) problems.push(`BODY_CAPTURE_MODE must be "off" or "synthetic" (got "${b.requested.slice(0, 20)}").`);
  if (b.mode !== "synthetic") return problems;
  if (b.rejectedHosts.length) problems.push(`BODY_CAPTURE_FIXTURE_HOSTS lists ${b.rejectedHosts.length} entry(ies) that are not .test hostnames (${b.rejectedHosts.join(", ")}). Capture only runs on names that cannot exist on the public internet.`);
  if (b.fixtureHosts.size === 0) problems.push("BODY_CAPTURE_MODE=synthetic needs BODY_CAPTURE_FIXTURE_HOSTS (one or more .test hostnames).");
  if (!b.storeDir) problems.push("BODY_CAPTURE_MODE=synthetic needs BODY_STORE_DIR.");
  if (!b.keyDir) problems.push("BODY_CAPTURE_MODE=synthetic needs BODY_KEY_DIR.");
  if (cfg.publicUrl?.startsWith("https:")) problems.push("Response-text capture is a fixture-only test facility and will not run on a public https site (PUBLIC_URL is set to one).");
  if (b.storeDir && b.keyDir && overlaps(b.storeDir, b.keyDir)) problems.push("BODY_STORE_DIR and BODY_KEY_DIR must be separate directories, neither inside the other.");
  for (const [name, dir] of [["BODY_STORE_DIR", b.storeDir], ["BODY_KEY_DIR", b.keyDir]]) {
    if (!dir) continue;
    for (const [other, path] of [["DATA_DIR", cfg.dataDir], ["BACKUP_DIR", cfg.backupDir], ["LEDGER_DIR", cfg.ledgerDir]]) {
      if (path && overlaps(dir, path)) problems.push(`${name} must not be, contain or sit inside ${other}: bodies and keys never share a place with the database, its backups or the ledger.`);
    }
  }
  return problems;
}
