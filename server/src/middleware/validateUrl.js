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
].forEach(([net, prefix]) => blocked.addSubnet(net, prefix, "ipv4"));

// IPv6
blocked.addAddress("::", "ipv6");
blocked.addAddress("::1", "ipv6");
blocked.addSubnet("fc00::", 7, "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");

// Check if ip is blocked
function isBlockedAddress(address, family) {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return blocked.check(mapped[1], "ipv4");
  return blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

// Check if the url provided is valid for our usecase.
export async function assertPublicUrl(raw) {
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

  await resolvePublicHost(url.hostname);
  return url;
}

// Resolve a hostname and return an address to connect to, refusing if ANY
// resolved address is private. Callers should connect to the returned address
// so a second DNS lookup can't swap in a private IP.
export async function resolvePublicHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  const addresses = literal
    ? [{ address: host, family: literal }]
    : await lookup(host, { all: true });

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
