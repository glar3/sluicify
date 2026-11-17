import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { config, startupProblems } from "./config.js";
import { openDb } from "./db/db.js";
import { startMaintenance } from "./db/maintenance.js";
import { createApp } from "./app.js";

const problems = startupProblems(config);
if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}

mkdirSync(config.dataDir, { recursive: true });
const db = openDb(join(config.dataDir, "sluicify.db"));
startMaintenance(db, config);

const server = createApp({ db }).listen(config.port, () => console.log(`Listening on :${config.port}`));

// docker stop sends SIGTERM: stop taking requests, let in-flight ones finish, close the
// database cleanly, and give up after 10 s (Docker kills the process at 15 s).
function shutdown(signal) {
  console.log(JSON.stringify({ event: "shutdown", signal }));
  server.close(() => {
    try {
      db.close();
    } catch {
      // already closed
    }
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => server.closeAllConnections(), 5000).unref();
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
