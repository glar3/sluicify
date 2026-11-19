// A repeatable local demo of the fixture-only response-capture feature. Nothing here is production code and nothing in it
// is reachable in a normal run of Sluicify: it starts a SEPARATE app instance (the real routes, the real web build, the real
// encrypted store) on 127.0.0.1 with synthetic content only:
//
//   - a fake sign-in provider (no Google or GitHub) and a fake scanner that "scans" the made-up page https://fx.test/
//     (a reserved .test name, so it could never be a real site), returning made-up scripts that contain FAKE secrets and
//     hostile markup on purpose;
//   - temporary directories for the database, the response store and the key ring (random test keys, deleted with the
//     directories when you stop it). Nothing touches the real data, ledger, volumes, keys or the running stack.
//
//   npm --prefix web run build          (once)
//   npm --prefix server run demo:capture
//
// Then follow the steps it prints. Commands while it runs: b = the "page" now serves version B, a = back to version A,
// d = jump the clock 25 hours (responses expire, the scan stays), r = reset the clock, q = quit.
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = (p) => import(new URL(`../../server/${p}`, import.meta.url).href);

if (process.env.NODE_ENV === "production" || process.env.PUBLIC_URL) {
  console.error("Refusing to run: this demo is for a local machine only (NODE_ENV=production or PUBLIC_URL is set).");
  process.exit(1);
}
if (!existsSync(join(root, "web", "dist", "index.html"))) {
  console.error("No web build found. Run:  npm --prefix web run build");
  process.exit(1);
}

const { HOST, SECRETS, fixtureBodies, fixtureEntries, fixtureStatus } = await server("test/helpers/captureFixtures.js");
const { startFakeProvider } = await server("test/helpers/fakeProvider.js");
const { fakeScanner } = await server("test/helpers/fakeScanner.js");
const { openDb } = await server("src/db/db.js");
const { config: baseConfig } = await server("src/config.js");
const { createApp } = await server("src/app.js");
const { createProviders } = await server("src/auth/providers.js");
const { createBodyService } = await server("src/bodies/service.js");
const { parseFixtureHosts } = await server("src/scanner/captureBoundary.js");

// The demo's only network trick: the made-up name resolves, in this process, to a documentation-style public address so the
// app's normal address checks accept it. Real DNS never resolves .test, so nothing here can reach a real site.
const { mock } = await import("node:test");
mock.method(dns, "lookup", async (name) => {
  if (name === HOST) return [{ address: "93.184.215.14", family: 4 }];
  throw new Error("getaddrinfo ENOTFOUND");
});
syncBuiltinESMExports();

const PORT = Number(process.env.DEMO_PORT || 3210);
const dir = mkdtempSync(join(tmpdir(), "sluicify-demo-"));
const clock = { offset: 0, now: () => Date.now() + clock.offset };
const live = { version: "A" };
const fake = await startFakeProvider();
const scanner = fakeScanner({ entries: fixtureEntries, bodies: () => fixtureBodies(live.version), status: fixtureStatus });

const db = openDb(join(dir, "sluicify.db"));
const base = `http://127.0.0.1:${PORT}`;
const bodiesCfg = { requested: "synthetic", mode: "synthetic", fixtureHosts: parseFixtureHosts(HOST).hosts, rejectedHosts: [], storeDir: join(dir, "bodies"), keyDir: join(dir, "keys"), globalMaxBytes: 64 * 1024 * 1024 };
const cfg = {
  ...baseConfig,
  trustedProxies: [],
  publicUrl: base,
  dailyUserScanLimit: 1000,
  bodies: bodiesCfg,
  google: { clientId: fake.clientId, clientSecret: fake.clientSecret, issuer: fake.issuer },
  github: {},
};
const bodies = createBodyService({ config: cfg, db, now: clock.now });
const stopMaintenance = bodies.startMaintenance();
const http = createServer(createApp({ db, config: cfg, providers: createProviders(cfg), now: clock.now, scanner, bodies }));
http.listen(PORT, "127.0.0.1");
await new Promise((r) => http.once("listening", r));

console.log(`
  Sluicify response capture: LOCAL DEMO (synthetic content only, test keys only, deleted when you stop it)

  Open ${base}

  1. Menu > Sign in > Continue with Google (a fake provider; no real account is involved).
     Click through the welcome (every question is optional).
  2. Type  fx.test  in the address box. A checkbox appears: "Keep this scan's scripts and styles for 24 hours".
     It only appears for fixture addresses, and it starts unticked. Type example.org to see it disappear.
  3. Tick it and scan. A line says what was kept (2 files) and what was skipped and why (a cookie-setting script).
  4. Requests > app.js > Response. You see the saved text, read-only, with line numbers and highlighting.
     The fake secrets (${SECRETS.aws}, ${SECRETS.email}, a JWT, an apiKey) are masked.
     Try: Search (or press /), Wrap, Show original (copy then says "Copy original text"), Expand.
     The text contains <script> and <img onerror> on purpose: it is shown as text and nothing runs.
  5. In THIS terminal type  b  and press Enter ("the page now serves version B"), then reload the page and open
     app.js > Response again: it still says version A. Nothing was fetched or rescanned.
  6. Type  d  (25 hours pass): reload and open Response again: expired. The scan itself is unchanged.
  7. Open style.css, cookie.js and logo.png to see the other states. Use "Delete saved responses" to remove them early.
  8. Try it on a phone-sized window (the reader becomes a full-screen dialog).

  Commands: b = serve version B   a = version A   d = jump 25 hours   r = reset clock   q = quit
`);

const rl = createInterface({ input: process.stdin });
const stop = () => {
  stopMaintenance();
  http.closeAllConnections();
  http.close();
  bodies.close();
  db.close();
  fake.close();
  rmSync(dir, { recursive: true, force: true });
  console.log("Stopped. Temporary files and test keys deleted.");
  process.exit(0);
};
rl.on("line", (line) => {
  const c = line.trim().toLowerCase();
  if (c === "b" || c === "a") {
    live.version = c.toUpperCase();
    console.log(`  the page now serves version ${live.version} (a NEW scan would capture it; saved ones do not change)`);
  } else if (c === "d") {
    clock.offset += 25 * 60 * 60 * 1000;
    console.log("  25 hours later: saved responses have expired");
  } else if (c === "r") {
    clock.offset = 0;
    console.log("  clock reset");
  } else if (c === "q") stop();
});
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
