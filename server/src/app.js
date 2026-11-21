import express from "express";
import helmet from "helmet";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderIndex } from "./indexHtml.js";
import { config as defaultConfig } from "./config.js";
import { scanRoutes } from "./routes/scan.js";
import { historyRoutes } from "./routes/history.js";
import { bodyRoutes } from "./routes/bodies.js";
import { shareRoutes } from "./routes/shares.js";
import { accountRoutes } from "./routes/account.js";
import { authRoutes } from "./auth/routes.js";
import { createProviders } from "./auth/providers.js";
import { loadSession, sameOriginWrites } from "./auth/session.js";
import { plainClientIp } from "./trustedProxies.js";
import { lockGate } from "./recovery.js";

const webDist = fileURLToPath(new URL("../../web/dist", import.meta.url));

// Everything but the listening socket, so tests can build an app around a
// temporary database, a fake scanner and a fake sign-in provider.
export function createApp({ db, config = defaultConfig, providers = createProviders(config), now = Date.now, scanner, recovery, bodies }) {
  const app = express();
  app.disable("x-powered-by");
  // Only the listed peers may supply the client IP (see trustedProxies.js); with none listed, req.ip is the peer.
  app.set("trust proxy", config.trustedProxies?.length ? config.trustedProxies : false);
  app.use(plainClientIp);
  // A database waiting for its decision ledger to be re-applied serves nothing but /health (see recovery.js).
  if (recovery) app.use(lockGate(recovery));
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

  app.get("/health", (_req, res) => res.json({ ok: true, ...(recovery?.status().locked ? { locked: true, reason: recovery.status().code } : {}) }));

  // Account data and capability links must never sit in a shared or CDN cache.
  app.use(["/api", "/auth"], (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(["/api", "/auth"], loadSession(db, now), sameOriginWrites(config.publicUrl));

  // Public settings the web app shows (contact on About/Privacy).
  // responseCapture appears only while response-text capture exists (never in a normal deployment). Synthetic mode names its
  // fixture hosts; real mode names none (any ordinary public address may ask, and the server decides again).
  app.get("/api/config", (_req, res) =>
    res.json({
      contactEmail: config.contactEmail,
      ...(bodies
        ? { responseCapture: { mode: bodies.mode, hosts: bodies.mode === "real" ? [] : [...config.bodies.fixtureHosts], limits: { bodyKiB: 256, scanMiB: 2, bodies: 50, ttlHours: 24 } } }
        : {}),
    }),
  );
  app.use("/auth", authRoutes({ db, providers, publicUrl: config.publicUrl, now }));
  app.use("/api", accountRoutes({ db, providers, publicUrl: config.publicUrl, now, bodies }));

  app.use("/api", scanRoutes({ db, config, now, scanner, bodies }));
  app.use("/api", historyRoutes({ db, now, bodies }));
  if (bodies) app.use("/api", bodyRoutes({ db, bodies, now })); // response-text capture: not mounted unless it is on
  app.use("/api", shareRoutes({ db, publicUrl: config.publicUrl, now }));

  // The web app's page shell. Read once; the social-sharing block is filled in from PUBLIC_URL.
  let shell;
  const page = (req, res, { social = true, status = 200 } = {}) => {
    try {
      shell ??= readFileSync(`${webDist}/index.html`, "utf8");
    } catch {
      return res.status(404).type("text").send("Not found");
    }
    res.status(status).type("html").send(renderIndex(shell, { origin: config.publicUrl, path: req.path, social }));
  };
  app.get("/", (req, res) => page(req, res));
  // Hashed build files never change under the same name, so browsers may keep them.
  app.use("/assets", express.static(`${webDist}/assets`, { immutable: true, maxAge: "1y" }));
  app.use(express.static(webDist, { index: false }));
  // Pages rendered by the web app.
  app.get(["/about", "/privacy", "/acceptable-use", "/account", "/history", "/shares", "/settings", "/settings/:tab"], (req, res) =>
    page(req, res),
  );
  // Shared scans: never indexed, never cached by anything in between.
  app.get("/s", (req, res) => {
    res.set({ "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" });
    page(req, res, { social: false });
  });
  // Anything else: JSON for the API, the web app's own "page not found" for pages.
  app.use((req, res) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/auth")) return res.status(404).json({ error: "Not found" });
    if (req.method === "GET" || req.method === "HEAD") return page(req, res, { social: false, status: 404 });
    res.status(404).end();
  });

  app.use((err, _req, res, _next) => {
    if (err.status) {
      if (err.retryAfter) res.set("Retry-After", String(err.retryAfter));
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err.message);
    res.status(500).json({ error: "Something went wrong" });
  });
  return app;
}
