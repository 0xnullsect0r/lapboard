/**
 * Did a request come through a reverse proxy? Used to keep the internal admin API
 * (/internal/admin/*, lib/internal-admin.ts) off the public port. No server imports: proxy.ts
 * uses it too.
 */

/** A loopback or private (RFC 1918, RFC 4193, link-local) address, IPv4, IPv6 or v4-mapped. */
export function isPrivateAddress(raw: string): boolean {
  const a = raw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const v4 = a.startsWith("::ffff:") ? a.slice(7) : a;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v4);
  if (m) {
    const [x, y] = [Number(m[1]), Number(m[2])];
    if ([m[1], m[2], m[3], m[4]].some((p) => Number(p) > 255)) return false;
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  if (!/^[0-9a-f:]+$/.test(a) || !a.includes(":")) return false;
  return a === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(a) || /^fe[89ab][0-9a-f]?:/.test(a);
}

/** The request came through a proxy (the public port), not straight from the private network. */
export function viaProxy(h: Headers): boolean {
  if (h.has("x-real-ip") || h.has("forwarded")) return true;
  const xff = h.get("x-forwarded-for");
  if (xff == null) return false;
  return xff.includes(",") || !isPrivateAddress(xff);
}

