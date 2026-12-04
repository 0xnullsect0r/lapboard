import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * RFC 6238 TOTP on node:crypto: HMAC-SHA-1, 6 digits, 30-second steps, one step
 * either side accepted. Pure functions; storage, replay refusal and recovery
 * codes are in lib/mfa.ts.
 */
export const STEP_SEC = 30;
export const DIGITS = 6;
export const WINDOW = 1;

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new secret: 20 random bytes (160 bits, the RFC's recommendation for SHA-1), base32. */
export const newSecret = () => base32Encode(randomBytes(20));

/** RFC 4226 HOTP for one counter value. */
export function hotp(key: Uint8Array, counter: number, digits = DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (unixSec: number) => Math.floor(unixSec / STEP_SEC);

/** The code for `secret` (base32) at a unix time. */
export const totpAt = (secret: string, unixSec: number, digits = DIGITS) => hotp(base32Decode(secret), stepAt(unixSec), digits);

/**
 * The step `code` matches within ±WINDOW of `unixSec`, or null. Steps at or
 * before `lastStep` (already spent) never match, so a code works once.
 */
export function matchStep(secret: string, code: string, unixSec: number, lastStep: number | null = null): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secret);
  const now = stepAt(unixSec);
  let found: number | null = null;
  // Check every candidate (no early exit), so timing doesn't say which step matched.
  for (let s = now - WINDOW; s <= now + WINDOW; s++) {
    const ok = timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(c));
    if (ok && (lastStep == null || s > lastStep) && found == null) found = s;
  }
  return found;
}

/** otpauth:// URI for authenticator apps (and the QR code). */
export function otpauthUri(secret: string, account: string, issuer = "Lapboard"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SEC}`;
}

/** The secret in groups of four for typing by hand. */
export const groupSecret = (s: string) => s.replace(/(.{4})/g, "$1 ").trim();
