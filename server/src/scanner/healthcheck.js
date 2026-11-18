import http from "node:http";
import { settings } from "./settings.js";

// Docker's healthcheck for the scanner: healthy only when it has proven its isolation.
http
  .get({ socketPath: settings.socket, path: "/health", timeout: 4000 }, (res) => {
    res.resume();
    process.exit(res.statusCode === 200 ? 0 : 1);
  })
  .on("error", () => process.exit(1))
  .on("timeout", () => process.exit(1));
