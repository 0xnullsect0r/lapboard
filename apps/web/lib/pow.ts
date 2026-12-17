import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { now, run } from "@/lib/db";
import { subKey } from "@/lib/secret";

/**
 * Proof-of-work for the forms that send mail (sign-up, password reset): docs/spec/accounts.md,
 * "Mail abuse". The server hands out a signed challenge; the browser finds a nonce such that
 * SHA-256("<challenge>:<nonce>") starts with POW_BITS zero bits (default 18: about a quarter
 * million hashes, under a second on a laptop, a few on an older phone), and sends both with
 * the form. Each challenge works once and for 10 minutes. No third party, no cookies, nothing for a person to solve.
 * POW_BITS=0 turns it off (tests, a private install).
 */
export const powBits = () => {
  const n = Number(process.env.POW_BITS ?? 18);
  return Number.isFinite(n) ? Math.max(0, Math.min(26, Math.floor(n))) : 18;
};
const TTL = 600;

const sign = (body: string) => createHmac("sha256", subKey("lapboard:pow")).update(body).digest("base64url");

/** A fresh challenge: "<id>.<expires>.<bits>.<purpose>.<signature>". */
export function issueChallenge(purpose: "signup" | "forgot", t = now()): { challenge: string; bits: number } {
  const bits = powBits();
  const body = `${randomBytes(16).toString("base64url")}.${t + TTL}.${bits}.${purpose}`;
  return { challenge: `${body}.${sign(body)}`, bits };
}

/** Leading zero bits of a digest. */
export function zeroBits(d: Buffer): number {
  let n = 0;
  for (const b of d) {
    if (b === 0) {
      n += 8;
      continue;
    }
    return n + Math.clz32(b) - 24;
  }
  return n;
}

export const POW_MESSAGE = "The form's anti-spam check didn't finish. Reload the page and try again.";

/**
 * Checks a solved challenge for `purpose` and uses it up. True when the work is done (or the
 * check is off). Spent challenges are kept until they expire, so each one counts once.
 */
export function checkPow(purpose: "signup" | "forgot", challenge: unknown, nonce: unknown, t = now()): boolean {
  if (powBits() === 0) return true;
  if (typeof challenge !== "string" || typeof nonce !== "string" || challenge.length > 200 || nonce.length > 32) return false;
  const parts = challenge.split(".");
  if (parts.length !== 5) return false;
  const [id, exp, bitsStr, what, sig] = parts;
  const body = `${id}.${exp}.${bitsStr}.${what}`;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
  if (what !== purpose || Number(exp) < t || Number(bitsStr) < powBits()) return false;
  if (zeroBits(createHash("sha256").update(`${challenge}:${nonce}`).digest()) < Number(bitsStr)) return false;
  run("DELETE FROM pow_used WHERE expires_at < ?", t);
  return Number(run("INSERT OR IGNORE INTO pow_used (id, expires_at) VALUES (?, ?)", id, Number(exp)).changes) === 1;
}
