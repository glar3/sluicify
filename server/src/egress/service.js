import { createEgressProxy } from "../scanner/egressProxy.js";

// The egress gateway container's only job: be the single way out for the scanner's browser.
// It holds no secrets and mounts no volumes; every connection is checked (public address, ports
// 80 and 443) before it is made. See scanner/egressProxy.js.
const port = Number(process.env.EGRESS_PORT ?? 3128);
const server = createEgressProxy();
server.listen(port, "0.0.0.0", () => console.log(JSON.stringify({ event: "egress_listening", port })));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));
