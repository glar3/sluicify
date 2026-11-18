// Host side. Reads `docker inspect` output for the three containers (stdin) and asserts the deployed
// configuration, not the compose file: ports, mounts, capabilities, networks, limits, user.
// Usage: docker inspect <app> <scanner> <egress> | node inspect-check.mjs <project>
import { readFileSync } from "node:fs";

const proj = process.argv[2];
const all = JSON.parse(readFileSync(0, "utf8"));
const by = (svc) => all.find((c) => c.Config.Labels["com.docker.compose.service"] === svc);
const app = by("app"), scanner = by("scanner"), egress = by("egress");
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(JSON.stringify({ name, ok, ...(ok ? {} : { detail }) }));
};
const nets = (c) => Object.keys(c.NetworkSettings.Networks).sort();
const mounts = (c) => c.Mounts.map((m) => `${m.Type}:${m.Name ?? m.Source}:${m.Destination}`);
// Variables whose value starts with FAKE- were planted by the verify override on purpose (see compose.verify.yml).
const envNames = (c) => (c.Config.Env ?? []).filter((e) => !e.split("=").slice(1).join("=").startsWith("FAKE-")).map((e) => e.split("=")[0]);
const SECRET = /^(GOOGLE_|GITHUB_|SLUICIFY_|TUNNEL_|DATA_DIR|BACKUP|DB_MAX|CONTACT_EMAIL|SESSION|COOKIE)/;
const published = (c) => Object.values(c.HostConfig.PortBindings ?? {}).flat().length;

for (const [label, c] of [["scanner", scanner], ["egress", egress]]) {
  check(`${label}: no published ports`, published(c) === 0, JSON.stringify(c.HostConfig.PortBindings));
  check(`${label}: not privileged`, c.HostConfig.Privileged === false);
  check(`${label}: no Docker socket or host path mounted`, !mounts(c).some((m) => /docker\.sock|^bind:/.test(m)), mounts(c).join(","));
  check(`${label}: root filesystem read-only`, c.HostConfig.ReadonlyRootfs === true);
  check(`${label}: all capabilities dropped`, (c.HostConfig.CapDrop ?? []).includes("ALL") || (c.HostConfig.CapDrop ?? []).includes("CAP_ALL"));
  check(`${label}: no-new-privileges`, (c.HostConfig.SecurityOpt ?? []).includes("no-new-privileges:true"));
  check(`${label}: no secret-looking environment variables`, !envNames(c).some((n) => SECRET.test(n)), envNames(c).filter((n) => SECRET.test(n)).join(","));
  check(`${label}: memory, CPU and process limits set`, c.HostConfig.Memory > 0 && c.HostConfig.NanoCpus > 0 && c.HostConfig.PidsLimit > 0, `mem=${c.HostConfig.Memory} cpu=${c.HostConfig.NanoCpus} pids=${c.HostConfig.PidsLimit}`);
  check(`${label}: runs as a non-root user`, !["", "root", "0", "0:0"].includes(c.Config.User ?? ""), c.Config.User);
  check(`${label}: does not share the host's network, pid or ipc namespace`, !["host"].includes(c.HostConfig.NetworkMode) && !c.HostConfig.PidMode && c.HostConfig.IpcMode !== "host");
}
check("scanner: only mount is the shared socket volume (plus tmpfs)", mounts(scanner).length === 1 && mounts(scanner)[0].endsWith(":/run/scanner"), mounts(scanner).join(","));
check("scanner: no data or backup volume", !mounts(scanner).some((m) => /sluicify-data|\/data|backups/.test(m)));
check("scanner: only capability added is SYS_CHROOT (for Chromium's sandbox)", JSON.stringify((scanner.HostConfig.CapAdd ?? []).map((x) => x.replace(/^CAP_/, ""))) === '["SYS_CHROOT"]', JSON.stringify(scanner.HostConfig.CapAdd));
check("scanner: Playwright's seccomp profile is applied", (scanner.HostConfig.SecurityOpt ?? []).some((o) => o.startsWith("seccomp=")));
check("scanner: attached to the internal scan network only", JSON.stringify(nets(scanner)) === JSON.stringify([`${proj}_scan`]), nets(scanner).join(","));
check("egress: no mounts at all", mounts(egress).length === 0, mounts(egress).join(","));
check("egress: no capability added", (egress.HostConfig.CapAdd ?? []).length === 0);
check("egress: on the scan network and the outbound network", JSON.stringify(nets(egress)) === JSON.stringify([`${proj}_outbound`, `${proj}_scan`]), nets(egress).join(","));
check("app: not on the scan network (Chromium has no route to it)", !nets(app).some((n) => n.endsWith("_scan")) && JSON.stringify(nets(app)) === JSON.stringify([`${proj}_front`]), nets(app).join(","));
check("app: published on loopback only", Object.values(app.HostConfig.PortBindings ?? {}).flat().every((b) => b.HostIp === "127.0.0.1"), JSON.stringify(app.HostConfig.PortBindings));
check("app: mounts are the data volume, the decision-ledger volume and the socket volume, and nothing else", mounts(app).length === 3 && mounts(app).some((m) => m.endsWith(":/data")) && mounts(app).some((m) => m.endsWith(":/ledger")) && mounts(app).some((m) => m.endsWith(":/run/scanner")), mounts(app).join(","));
check("app: runs as uid 1001 (owner of the existing data volume), read-only root, all caps dropped", app.Config.User === "1001:1001" && app.HostConfig.ReadonlyRootfs === true && (app.HostConfig.CapDrop ?? []).includes("ALL"), app.Config.User);
console.log(JSON.stringify({ summary: true, failed }));
process.exit(failed ? 1 : 0);
