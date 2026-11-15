import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { fileURLToPath } from "node:url";
import { config as defaultConfig } from "./config.js";
import scanRoutes, { cachedFor } from "./routes/scan.js";
import { accountRoutes } from "./routes/account.js";
import { authRoutes } from "./auth/routes.js";
import { createProviders } from "./auth/providers.js";
import { loadSession, sameOriginWrites } from "./auth/session.js";

const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));

// Everything but the listening socket, so tests can build an app around a
// temporary database, a fake scanner and a fake sign-in provider.
export function createApp({ db, config = defaultConfig, providers = createProviders(config), now = Date.now }) {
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
      // helmet's default Referrer-Policy is no-referrer: links out of Sluicify
      // never tell the next site which page (or share link) you came from.
    }),
  );
  app.use(express.json({ limit: "10kb" }));

  app.get("/health", (_req, res) => res.json({ ok: true }));

  // Account data and capability links must never sit in a shared or CDN cache.
  app.use(["/api", "/auth"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(["/api", "/auth"], loadSession(db, now), sameOriginWrites(config.publicUrl));

  // Public settings the web app shows (contact on About/Privacy).
  app.get("/api/config", (_req, res) => res.json({ contactEmail: config.contactEmail }));
  app.use("/auth", authRoutes({ db, providers, publicUrl: config.publicUrl, now }));
  app.use("/api", accountRoutes({ db, providers, publicUrl: config.publicUrl, now }));

  // Each scan launches a browser, so cap scans per IP per day. Cached results
  // launch nothing, so they're free.
  app.use(
    "/api/scan",
    rateLimit({
      windowMs: 24 * 60 * 60 * 1000,
      limit: config.dailyScanLimit,
      skip: (req) => Boolean(cachedFor(req.body)),
      message: { error: "Daily scan limit reached, try again tomorrow" },
    }),
  );
  app.use("/api", scanRoutes);

  app.use(express.static(webDist));
  // Pages rendered by the web app.
  app.get(["/about", "/privacy", "/acceptable-use", "/account", "/history", "/shares"], (_req, res) =>
    res.sendFile("index.html", { root: webDist }),
  );

  app.use((err, _req, res, _next) => {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(err.message);
    res.status(500).json({ error: "Something went wrong" });
  });
  return app;
}
