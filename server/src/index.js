import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import { openDb } from "./db/db.js";
import { startMaintenance } from "./db/maintenance.js";
import scanRoutes, { cachedFor } from "./routes/scan.js";

mkdirSync(config.dataDir, { recursive: true });
const db = openDb(join(config.dataDir, "sluicify.db"));
startMaintenance(db, config);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", config.trustProxy);
// Previews load images/video straight from the scanned site in the visitor's
// browser (we never proxy media), so media sources must be allowed anywhere.
const anywhere = ["'self'", "https:", "http:", "data:", "blob:"];
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "img-src": anywhere,
        "media-src": anywhere,
        "connect-src": anywhere, // hls.js fetches playlists/segments
        "worker-src": ["'self'", "blob:"], // hls.js worker
      },
    },
  }),
);
app.use(express.json({ limit: "10kb" }));

app.get("/health", (_request, response) => response.json({ ok: true }));
// Public settings the web app shows (contact on About/Privacy).
app.get("/api/config", (_request, response) => response.json({ contactEmail: config.contactEmail }));

// Routes
// Each scan launches a browser, so cap scans per IP per day. Cached results
// launch nothing, so they're free.
app.use(
  "/api/scan",
  rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    limit: config.dailyScanLimit,
    skip: (request) => Boolean(cachedFor(request.body)),
    message: { error: "Daily scan limit reached, try again tomorrow" },
  }),
);
app.use("/api", scanRoutes);

const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));
app.use(express.static(webDist));
// The info pages are rendered by the web app, so serve it for their paths too.
app.get(["/about", "/privacy", "/acceptable-use"], (_request, response) =>
  response.sendFile("index.html", { root: webDist }),
);

app.use((err, _request, response, _next) => {
  if (err.status) return response.status(err.status).json({ error: err.message });
  console.error(err.message);
  response.status(500).json({ error: "Scan failed" });
});

app.listen(config.port, () => console.log(`Listening on :${config.port}`));
