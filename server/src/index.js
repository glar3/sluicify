import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { openDb } from "./db/db.js";
import { startMaintenance } from "./db/maintenance.js";
import { createApp } from "./app.js";

mkdirSync(config.dataDir, { recursive: true });
const db = openDb(join(config.dataDir, "sluicify.db"));
startMaintenance(db, config);

createApp({ db }).listen(config.port, () => console.log(`Listening on :${config.port}`));
