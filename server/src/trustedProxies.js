import net from "node:net";

// Which direct peers may tell us who the visitor is (via X-Forwarded-For). In the Compose deployment that is
// the tunnel container(s) and nothing else: they sit on the app's own network at fixed addresses. Anyone else
// who can reach the app directly (the host's loopback port, another container Docker forwards from) is just a
// caller, and whatever X-Forwarded-For it sends is ignored. There is deliberately no hop count and no "trust
// everything": a count believes any caller that is one hop away, and that is the whole bug.
//
// TRUSTED_PROXIES is a comma-separated list of exact addresses (or narrow CIDR ranges). An entry that is not
// an IP, or that is wider than a /24 (IPv4) or /64 (IPv6), is dropped and reported: a range that wide is not an
// explicitly trusted path, and a typo must fail toward trusting fewer peers.

const MIN_PREFIX = { 4: 24, 6: 64 };

export function parseTrustedProxies(raw) {
  const trusted = [];
  const rejected = [];
  for (const part of String(raw ?? "").split(",")) {
    const entry = part.trim();
    if (!entry) continue;
    const [addr, prefix, ...extra] = entry.split("/");
    const family = net.isIP(addr);
    const bits = prefix === undefined ? null : /^\d{1,3}$/.test(prefix) ? Number(prefix) : NaN;
    const max = family === 4 ? 32 : 128;
    const ok = family && !extra.length && (bits === null || (bits <= max && bits >= MIN_PREFIX[family]));
    (ok ? trusted : rejected).push(entry);
  }
  return { trusted, rejected };
}

// Express believes whatever is rightmost among the untrusted entries of X-Forwarded-For when the peer is
// trusted. If that value is not an IP at all, fall back to the peer's own address rather than let a caller
// mint a new rate-limit bucket per garbage string.
export function plainClientIp(req, _res, next) {
  if (net.isIP(req.ip) === 0) Object.defineProperty(req, "ip", { value: req.socket.remoteAddress ?? "unknown", configurable: true });
  next();
}
