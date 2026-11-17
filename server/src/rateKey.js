import { isIP } from "node:net";

// Rate limits key on the visitor's address. A single IPv6 visitor controls a whole /64
// (billions of addresses), so rotating addresses would dodge a per-address limit. Key IPv6
// by its /64 prefix instead, and treat an IPv4-mapped IPv6 address as the plain IPv4 it is.
export function ipKey(ip) {
  if (typeof ip !== "string" || !ip) return "unknown";
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  const bare = ip.split("%")[0];
  if (isIP(bare) !== 6) return ip;

  const [head, tail] = bare.split("::");
  const side = (s) => (s ? s.split(":") : []);
  let left = side(head);
  let right = tail === undefined ? [] : side(tail);
  // A trailing dotted IPv4 (::ffff:1.2.3.4 style) is two groups.
  const dotted = (groups) => {
    const last = groups[groups.length - 1];
    if (!last?.includes(".")) return groups;
    const [a, b, c, d] = last.split(".").map(Number);
    return [...groups.slice(0, -1), ((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
  };
  left = dotted(left);
  right = dotted(right);
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.padStart(4, "0").toLowerCase()).join(":")}::/64`;
}
