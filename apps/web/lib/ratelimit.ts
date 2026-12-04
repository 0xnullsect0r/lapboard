/**
 * In-memory limiter per key (client address, account, user). Fixed window; once
 * a key goes over, each further try doubles the wait (up to 64 windows), so a
 * guesser slows down while the real person waits minutes at most. Limits reset
 * on restart, which is fine.
 */
interface Slot {
  n: number;
  reset: number;
}

declare global {
  var __lapLimits: Map<string, Slot> | undefined;
}
const slots = (): Map<string, Slot> => (globalThis.__lapLimits ??= new Map());
const MAX_KEYS = 50_000;

function sweep(t: number) {
  const m = slots();
  if (m.size < MAX_KEYS) return;
  for (const [k, v] of m) if (v.reset < t) m.delete(k);
  // Still full: drop the oldest half rather than grow without bound.
  if (m.size >= MAX_KEYS) [...m.keys()].slice(0, m.size >> 1).forEach((k) => m.delete(k));
}

/** Counts one try for `key`; false when over `max` in the window. */
export function allowAttempt(key: string, max = 8, windowMs = 5 * 60_000): boolean {
  const t = Date.now();
  const m = slots();
  const a = m.get(key);
  if (!a || a.reset < t) {
    sweep(t);
    m.set(key, { n: 1, reset: t + windowMs });
    return true;
  }
  a.n++;
  if (a.n <= max) return true;
  a.reset = t + windowMs * 2 ** Math.min(a.n - max - 1, 6);
  return false;
}

/** Would one more try for `key` be refused? (Doesn't count one.) */
export function isLimited(key: string, max = 8): boolean {
  const a = slots().get(key);
  return !!a && a.reset >= Date.now() && a.n >= max;
}

/** Counts a try without asking (a failed sign-in against an account). */
export function countAttempt(key: string, max = 8, windowMs = 5 * 60_000) {
  allowAttempt(key, max, windowMs);
}

/** For tests. */
export function resetLimits() {
  globalThis.__lapLimits = undefined;
}

/**
 * The client's address, the one place it is worked out (rate limits, last_ip, the audit
 * log). With TRUST_PROXY (the default; Nginx Proxy Manager in front): X-Real-IP, which the
 * proxy sets from the connection itself, else the RIGHTMOST X-Forwarded-For entry (the one
 * our proxy appended). Never the leftmost: the client writes that one and can put anything
 * there. With TRUST_PROXY=false no header is believed and every client is "direct".
 */
export function clientIp(h: Headers): string {
  if (process.env.TRUST_PROXY === "false") return "direct";
  const real = h.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  const hops = (h.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return (hops.at(-1) ?? "local").slice(0, 64);
}

/**
 * The rate-limit key for a request: its client address (clientIp). IPv6 addresses count
 * by their /64, since one customer controls a whole network.
 */
export function clientKey(req: Request): string {
  const ip = clientIp(req.headers);
  if (ip.includes(":") && !ip.startsWith("::ffff:")) {
    const parts = ip.split("::")[0].split(":");
    return parts.slice(0, 4).join(":") + "::/64";
  }
  return ip;
}
