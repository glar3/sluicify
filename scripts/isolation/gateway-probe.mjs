// Runs INSIDE the egress gateway container. Asks: if the gateway itself were compromised, what could it reach?
// Two kinds of line:
//   { name, expect, got, ok }          a boundary that must hold (the gateway holds nothing, and cannot reach the app or the scanner's listeners)
//   { residual: true, name, got }      a KNOWN LIMIT shown on purpose: what Docker networking alone does not stop
// Usage: node - APP_IP VICTIM_IP SCANNER_IP FAKE...
import net from "node:net";
import { accessSync, constants, readdirSync, writeFileSync } from "node:fs";

const [appIp, victimIp, scannerIp, ...fakes] = process.argv.slice(2);
const results = [];
const note = (name, expect, got) => {
  const ok = expect === got;
  results.push({ name, expect, got, ok });
  console.log(JSON.stringify({ name, expect, got, ok }));
};
const residual = (name, got) => console.log(JSON.stringify({ residual: true, name, got }));
const reach = (host, port) =>
  new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 3000 });
    s.on("connect", () => (s.destroy(), resolve("reached")));
    s.on("timeout", () => (s.destroy(), resolve("failed")));
    s.on("error", () => resolve("failed"));
  });

// What the gateway holds: nothing.
const env = Object.entries(process.env).map(([k, v]) => `${k}=${v}`).join("\n");
note("the gateway's environment holds none of the fake secrets", false, fakes.some((f) => f && env.includes(f)));
for (const dir of ["/data", "/run/scanner", "/app/server/data"]) {
  let present = true;
  try {
    accessSync(dir, constants.F_OK);
  } catch {
    present = false;
  }
  note(`the gateway has no ${dir} (no database, no control volume)`, false, present);
}
let wrote = "no";
try {
  writeFileSync("/probe-write-test", "x");
  wrote = "yes";
} catch {
  // read-only root: expected
}
note("the gateway's filesystem is read-only", "no", wrote);
note("the gateway holds no mounted secrets or volumes under /run", true, readdirSync("/run").every((f) => !/secret|scanner|data/.test(f)));

// What the Docker network separation still stops, even for a compromised gateway.
if (scannerIp) for (const port of [22, 80, 3000, 9222, 9229]) note(`the gateway finds nothing listening in the scanner (${scannerIp}:${port})`, "failed", await reach(scannerIp, port));

// KNOWN RESIDUAL found by this very check: the gateway is on its own bridge network, not the app's, and one would
// expect Docker to keep the two apart. On the machine this was run on it did not (see the result below). On a
// Linux host with Docker's default iptables isolation it may be dropped; that is not verified for the target host.
if (appIp) residual(`can the gateway reach the app container on the app's own network (${appIp}:3000)? "reached" means Docker forwarded between the two bridges: it is the app's normal public port, but that path skips the tunnel and lets a caller choose X-Forwarded-For, so per-IP limits can be sidestepped`, await reach(appIp, 3000));

// KNOWN RESIDUALS. Docker puts no destination filter on the gateway's own outbound network, so a compromised
// gateway is limited only by what is routable from there. These lines show what that means.
if (victimIp) residual(`a compromised gateway CAN reach a private host on its outbound network (${victimIp}:80). On a real host that is the LAN/VCN, the cloud metadata address and the Docker host's bridge address, unless the HOST firewalls it`, await reach(victimIp, 80));
residual("a compromised gateway can open TCP connections to any port on a public host (1.1.1.1:53), not just 80/443", await reach("1.1.1.1", 53));
residual("a compromised gateway can open a connection to the cloud metadata address (169.254.169.254:80); here there is no such host, so a timeout says nothing about a real VM", await reach("169.254.169.254", 80));

const bad = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, total: results.length, failed: bad }));
process.exit(bad ? 1 : 0);
