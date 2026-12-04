import { hkdfSync } from "node:crypto";

/**
 * The master secret: SECRET_KEY (docs/spec/accounts.md), or JWT_SECRET on
 * installs that predate it. One master key never does two jobs: each use takes
 * its own HKDF-SHA256 sub-key by purpose ("lapboard:jwt", "lapboard:encrypt", …).
 */
function master(): string {
  const s = process.env.SECRET_KEY || process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("SECRET_KEY must be set (at least 32 characters)");
  return s;
}

const cache = new Map<string, Uint8Array>();

/** A 32-byte key for one purpose, e.g. subKey("lapboard:encrypt") for TOTP secrets at rest. */
export function subKey(purpose: string): Uint8Array {
  const m = master();
  const k = `${purpose}\u0000${m}`;
  let v = cache.get(k);
  if (!v) {
    v = new Uint8Array(hkdfSync("sha256", m, new Uint8Array(0), purpose, 32));
    cache.set(k, v);
  }
  return v;
}
