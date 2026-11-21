import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

const blocked = new BlockList();

// IPv4 ranges that must never be reachable
[
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
  ["192.0.2.0", 24], // documentation ranges
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.31.196.0", 24], // AS112 anycast
  ["192.52.193.0", 24], // AMT anycast
  ["192.175.48.0", 24], // AS112 anycast
].forEach(([net, prefix]) => blocked.addSubnet(net, prefix, "ipv4"));

// IPv6
blocked.addAddress("::", "ipv6");
blocked.addAddress("::1", "ipv6");
blocked.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");
// Ranges that embed or translate an IPv4 address, so they could reach a private
// IPv4 host through the network's IPv6 transition setup. Public sites don't use them.
blocked.addSubnet("::", 96, "ipv6"); // IPv4-compatible (deprecated)
// No ::ffff:0:0/96 rule: BlockList already checks IPv4-mapped addresses against
// the IPv4 ranges above, and that rule would block every IPv4 address.
blocked.addSubnet("64:ff9b::", 96, "ipv6"); // NAT64
blocked.addSubnet("64:ff9b:1::", 48, "ipv6"); // local NAT64
blocked.addSubnet("2002::", 16, "ipv6"); // 6to4
blocked.addSubnet("2001::", 32, "ipv6"); // Teredo
blocked.addSubnet("2001:db8::", 32, "ipv6"); // documentation
blocked.addSubnet("100::", 64, "ipv6"); // discard
blocked.addSubnet("fec0::", 10, "ipv6"); // site-local (deprecated)
blocked.addSubnet("2001:10::", 28, "ipv6"); // ORCHID (deprecated)
blocked.addSubnet("2620:4f:8000::", 48, "ipv6"); // AS112 anycast

// Check if ip is blocked
function isBlockedAddress(address, family) {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return blocked.check(mapped[1], "ipv4");
  return blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

// Only the standard web ports, for scans and for everything the browser loads while scanning
// (the egress gateway applies the same rule to every connection).
export const ALLOWED_PORTS = new Set([80, 443]);
export const portOf = (url) => (url.port === "" ? (url.protocol === "http:" ? 80 : 443) : Number(url.port));

// The part of the check that needs no network: shape, scheme, credentials and port. The scanner
// repeats this on every job it is handed, because it has no DNS of its own.
export function parseTarget(raw) {
  if (typeof raw !== "string" || raw.length > 2048) {
    throw new Error("Invalid URL");
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid URL");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only http and https URLs are allowed");
  }
  if (url.username || url.password) {
    throw new Error("URLs with credentials are not allowed");
  }
  if (!ALLOWED_PORTS.has(portOf(url))) {
    throw new Error("Only the standard web ports (80 and 443) are allowed");
  }
  return url;
}

// The part of the address check that needs no DNS: a host that is an IP literal must be public. A name passes here;
// whoever connects to it resolves it and checks every address (resolvePublicHost, and the egress gateway for the browser).
export function isBlockedLiteralHost(hostname) {
  const host = String(hostname ?? "").replace(/^\[|\]$/g, "");
  const family = isIP(host);
  return family ? isBlockedAddress(host, family) : false;
}

// Check if the url provided is valid for our usecase.
export async function assertPublicUrl(raw) {
  const url = parseTarget(raw);
  await resolvePublicHost(url.hostname);
  return url;
}

// Resolve a hostname and return an address to connect to, refusing if ANY
// resolved address is private. Callers should connect to the returned address
// so a second DNS lookup can't swap in a private IP.
export async function resolvePublicHost(hostname, lookupFn = lookup) {
  const host = hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  let addresses;
  if (literal) addresses = [{ address: host, family: literal }];
  else {
    try {
      addresses = await lookupFn(host, { all: true });
    } catch {
      // A typo'd domain would otherwise show the raw "getaddrinfo ENOTFOUND" text.
      throw new Error("We couldn't find that site. Check the address.");
    }
  }

  for (const { address, family } of addresses) {
    if (isBlockedAddress(address, family)) {
      throw new Error("That address is not allowed");
    }
  }
  return addresses[0];
}

export async function validateUrl(request, response, next) {
  try {
    request.targetUrl = await assertPublicUrl(request.body?.url);
    next();
  } catch (err) {
    response.status(400).json({ error: err.message });
  }
}
