import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { subKey } from "@/lib/secret";

/**
 * Values encrypted at rest (TOTP secrets): AES-256-GCM under
 * subKey("lapboard:encrypt"), as text `v1.<iv>.<tag>.<body>` (base64url, 12-byte
 * IV, 16-byte tag). Every value has a context (e.g. `totp:<uid>`) bound in as
 * additional authenticated data, so a value copied to another row won't decrypt.
 *
 * Once data exists this format is permanent: changing the prefix, the key
 * purpose or a context makes stored values unreadable.
 */
const PREFIX = "v1";

export function seal(plain: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", subKey("lapboard:encrypt"), iv);
  c.setAAD(Buffer.from(context, "utf8"));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [PREFIX, iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

/** The plaintext, or null when the value is malformed, tampered with, or from another context. */
export function unseal(value: string | null | undefined, context: string): string | null {
  if (!value) return null;
  const p = value.split(".");
  if (p.length !== 4 || p[0] !== PREFIX) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", subKey("lapboard:encrypt"), Buffer.from(p[1], "base64url"));
    d.setAAD(Buffer.from(context, "utf8"));
    d.setAuthTag(Buffer.from(p[2], "base64url"));
    return Buffer.concat([d.update(Buffer.from(p[3], "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
