import "server-only";
import { all, canonHash, now, one, run } from "@/lib/db";
import { blockedDomain } from "@/lib/maildomains";

/**
 * Mail (docs/spec/accounts.md, "Mail"). Everything goes through the `outbox`
 * table: queueMail() writes a row, a loop in the web process sends due rows.
 * A mail outage delays a message rather than losing it, and a request never
 * waits on the mail server.
 *
 * SMTP comes from SMTP_HOST, SMTP_PORT (587 = STARTTLS), SMTP_USER, SMTP_PASS
 * and MAIL_FROM. Without SMTP_HOST (self-host, dev) each mail is written to the
 * server log instead, links included, and marked sent.
 *
 * Abuse limits ("Mail abuse" in the spec), enforced here for every message whatever
 * queued it: nothing goes to a text-message gateway or a throwaway inbox; at most
 * MAIL_PER_ADDRESS_HOUR (2) and MAIL_PER_ADDRESS_DAY (4) mails a stranger could cause to
 * one address; nothing but its confirmation link to an unconfirmed address; and
 * once MAIL_HOURLY_CAP (20) mails have gone out in the last hour, the rest are held,
 * not sent, and the admin is alerted (log, audit, admin health, MAIL_ALERT_TO).
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Retry backoff: 1 min, doubling, at most 6 h. Given up 24 h after it was queued. */
export const backoffSec = (attempts: number) => Math.min(6 * 3600, 60 * 2 ** Math.max(0, attempts - 1));
export const GIVE_UP_SEC = 24 * 3600;
const BATCH = 20;

/** Header-safe: no line breaks in an address or subject. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

const envInt = (name: string, dflt: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt;
};
export const perAddressHour = () => envInt("MAIL_PER_ADDRESS_HOUR", 2);
export const perAddressDay = () => envInt("MAIL_PER_ADDRESS_DAY", 4);
export const hourlyCap = () => envInt("MAIL_HOURLY_CAP", 20);

/**
 * Mail that someone other than the address's owner can cause (a logged-out form, or another
 * account typing the address in): the per-address limits count and apply to these. Notices
 * to a signed-in owner about their own account (password changed, passkey added…) don't.
 */
const STRANGER_KINDS = new Set(["verify", "reset", "signup-exists", "email-taken", "email-change"]);

/** Kinds that may go to an address that is not confirmed yet: the confirmation links themselves. */
const FIRST_CONTACT = new Set(["verify", "email-change"]);

/**
 * Why a message to `to` would not be queued now, or null when it may go. Besides the domain and
 * per-address limits: an address that belongs to an account but isn't confirmed gets nothing
 * except its confirmation link, and at most 2 of those a day.
 */
export function mailRefusal(to: string, kind = "", t = now()): string | null {
  const addr = oneLine(to).toLowerCase();
  const blocked = blockedDomain(addr);
  if (blocked) return blocked === "sms" ? "text-message gateway" : "throwaway inbox";
  const canon = canonHash(addr);
  const c = one<{ h: number; d: number; v: number }>(
    `SELECT SUM(created_at > ?) AS h, COUNT(*) AS d, SUM(kind = 'verify') AS v FROM outbox
     WHERE to_canon = ? AND created_at > ? AND kind IN (${[...STRANGER_KINDS].map(() => "?").join(",")})`,
    t - 3600,
    canon,
    t - 86400,
    ...STRANGER_KINDS,
  );
  if (STRANGER_KINDS.has(kind)) {
    if ((c?.h ?? 0) >= perAddressHour()) return "per-address hourly limit";
    if ((c?.d ?? 0) >= perAddressDay()) return "per-address daily limit";
  }
  const acct = one<{ v: number | null }>("SELECT email_verified_at AS v FROM users WHERE email = ? COLLATE NOCASE", addr);
  if (acct && acct.v == null) {
    if (!FIRST_CONTACT.has(kind)) return "address not confirmed";
    if (kind === "verify" && (c?.v ?? 0) >= 2) return "confirmation daily limit";
  }
  return null;
}

/**
 * Queues a mail. Returns its outbox id, or 0 when the abuse limits refused it (the caller
 * answers the same either way: a form never learns whether a mail went).
 */
export function queueMail(m: Mail, kind = ""): number {
  const t = now();
  const why = mailRefusal(m.to, kind, t);
  if (why) {
    console.warn(`[mail] not queued (${why}): ${JSON.stringify(m.subject)} to ${maskAddr(m.to)}`);
    return 0;
  }
  const id = Number(
    run(
      "INSERT INTO outbox (to_addr, to_canon, subject, text, html, created_at, next_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      oneLine(m.to).slice(0, 254),
      canonHash(oneLine(m.to)),
      oneLine(m.subject).slice(0, 200),
      m.text,
      m.html ?? null,
      t,
      t,
      kind,
    ).lastInsertRowid,
  );
  startMailer();
  queueMicrotask(() => void sendDue().catch(() => {}));
  return id;
}

export const smtpConfigured = () => !!process.env.SMTP_HOST;

type Sender = (m: Mail & { from: string }) => Promise<void>;

declare global {
  var __lapMailer: { timer: NodeJS.Timeout | null; busy: boolean; send: Sender | null } | undefined;
}
const state = () => (globalThis.__lapMailer ??= { timer: null, busy: false, send: null });

/** For tests: replace the transport (null = default: SMTP when configured, else the log). */
export function setMailTransport(send: Sender | null) {
  state().send = send;
}

async function defaultSend(m: Mail & { from: string }) {
  if (!smtpConfigured()) {
    console.log(`[mail] (SMTP not configured) to=${m.to} subject=${JSON.stringify(m.subject)}\n${m.text}`);
    return;
  }
  const nodemailer = await import("nodemailer");
  const port = Number(process.env.SMTP_PORT ?? 587);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
    connectionTimeout: 20_000,
    socketTimeout: 30_000,
  });
  await transport.sendMail({ from: m.from, to: m.to, subject: m.subject, text: m.text, html: m.html });
}

const fromAddr = () => process.env.MAIL_FROM || "Lapboard <lapboard@localhost>";

/** Sends every due row (a batch at a time). Returns how many went out. */
export async function sendDue(t = now()): Promise<number> {
  const st = state();
  if (st.busy) return 0;
  st.busy = true;
  let sent = 0;
  try {
    const rows = all<{ id: number; to_addr: string; subject: string; text: string; html: string | null; attempts: number; created_at: number }>(
      "SELECT id, to_addr, subject, text, html, attempts, created_at FROM outbox WHERE sent_at IS NULL AND failed_at IS NULL AND held_at IS NULL AND next_at <= ? ORDER BY id LIMIT ?",
      t,
      BATCH,
    );
    let lastHour = one<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE sent_at > ?", t - 3600)?.n ?? 0;
    for (const r of rows) {
      if (lastHour >= hourlyCap()) {
        run("UPDATE outbox SET held_at = ? WHERE id = ?", t, r.id);
        capAlert(t, lastHour);
        continue;
      }
      lastHour++;
      try {
        await (st.send ?? defaultSend)({ from: fromAddr(), to: r.to_addr, subject: r.subject, text: r.text, html: r.html ?? undefined });
        run("UPDATE outbox SET sent_at = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?", now(), r.id);
        sent++;
      } catch (e) {
        const attempts = r.attempts + 1;
        const err = (e instanceof Error ? e.message : String(e)).slice(0, 500);
        const giveUp = t - r.created_at >= GIVE_UP_SEC;
        run("UPDATE outbox SET attempts = ?, next_at = ?, last_error = ?, failed_at = ? WHERE id = ?", attempts, t + backoffSec(attempts), err, giveUp ? t : null, r.id);
        if (giveUp) console.error(`[mail] gave up on outbox ${r.id} after ${attempts} attempts: ${err}`);
      }
    }
  } finally {
    st.busy = false;
  }
  return sent;
}

/**
 * Hourly tidy-up ("Mail abuse" in the spec): outbox rows go after 30 days (blanked ones, from
 * deleted accounts, after 2), and an account whose address was never confirmed is deleted
 * after 7 days if it holds nothing (no recordings, no paired phone). Returns what it removed.
 */
export function mailHousekeeping(t = now()): { outbox: number; accounts: number } {
  const outbox =
    Number(run("DELETE FROM outbox WHERE created_at < ? AND (sent_at IS NOT NULL OR failed_at IS NOT NULL)", t - 30 * 86400).changes) +
    Number(run("DELETE FROM outbox WHERE to_addr = '' AND created_at < ?", t - 2 * 86400).changes);
  const accounts = Number(
    run(
      `DELETE FROM users WHERE email_verified_at IS NULL AND role = 'user' AND created_at < ?
         AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.user_id = users.id)`,
      t - 7 * 86400,
    ).changes,
  );
  if (accounts) {
    console.log(`[mail] removed ${accounts} account(s) never confirmed in 7 days`);
    run("INSERT INTO audit (at, action, detail) VALUES (?, 'account.purged_unconfirmed', ?)", t, `${accounts} account(s)`);
  }
  return { outbox, accounts };
}

/** Starts the once-a-minute send loop and the hourly tidy-up (idempotent). */
export function startMailer() {
  const st = state();
  if (st.timer || process.env.VITEST) return;
  let ticks = 0;
  st.timer = setInterval(() => {
    void sendDue().catch((e) => console.error("[mail] loop", e));
    if (ticks++ % 60 === 0) {
      try {
        mailHousekeeping();
      } catch (e) {
        console.error("[mail] housekeeping", e);
      }
    }
  }, 60_000);
  st.timer.unref?.();
}

export const outboxStats = () =>
  one<{ pending: number; failed: number; held: number; lastHour: number }>(
    "SELECT SUM(sent_at IS NULL AND failed_at IS NULL AND held_at IS NULL) AS pending, SUM(failed_at IS NOT NULL) AS failed, SUM(held_at IS NOT NULL AND sent_at IS NULL AND failed_at IS NULL) AS held, SUM(sent_at > ?) AS lastHour FROM outbox",
    now() - 3600,
  ) ?? { pending: 0, failed: 0, held: 0, lastHour: 0 };

/** "a***@example.com": enough to recognise a pattern in the log, not the whole address. */
export const maskAddr = (a: string) => {
  const i = a.lastIndexOf("@");
  return i > 0 ? `${a[0]}***${a.slice(i)}` : "***";
};

declare global {
  var __lapMailAlert: number | undefined;
}

/**
 * The hourly cap was reached: held mail waits for an admin (releaseHeld). Alerts at most once
 * an hour: the server log, the audit log, and a plain mail to MAIL_ALERT_TO sent straight
 * through SMTP (it is the one message the cap lets past).
 */
function capAlert(t: number, n: number) {
  if (globalThis.__lapMailAlert && t - globalThis.__lapMailAlert < 3600) return;
  globalThis.__lapMailAlert = t;
  const msg = `Lapboard mail: ${n} mails went out in the last hour (cap ${hourlyCap()}). Further mail is held, not sent. Check the outbox and the audit log for abuse, then release held mail from the admin (or POST /internal/admin/mail/release).`;
  console.error(`[mail] HOURLY CAP REACHED: ${msg}`);
  try {
    run("INSERT INTO audit (at, action, detail) VALUES (?, 'mail.cap_reached', ?)", t, `${n} in the last hour; cap ${hourlyCap()}`);
  } catch {
    /* audit is best effort here */
  }
  const to = process.env.MAIL_ALERT_TO;
  if (to && smtpConfigured() && !state().send) void defaultSend({ from: fromAddr(), to, subject: "Lapboard: outbound mail cap reached", text: msg }).catch(() => {});
}

/** Releases held mail (an admin decided it is legitimate): it goes out on the next send. Returns how many. */
export function releaseHeld(): number {
  globalThis.__lapMailAlert = undefined;
  return Number(run("UPDATE outbox SET held_at = NULL, next_at = ? WHERE held_at IS NOT NULL AND sent_at IS NULL AND failed_at IS NULL", now()).changes);
}

/** Drops held mail (it was abuse). Returns how many. */
export function dropHeld(): number {
  return Number(run("UPDATE outbox SET failed_at = ?, last_error = 'dropped by admin (held by the hourly cap)' WHERE held_at IS NOT NULL AND sent_at IS NULL AND failed_at IS NULL", now()).changes);
}

/* ---------------------------------------------------------------- links and messages */

export const PUBLIC_URL_MISSING =
  "PUBLIC_URL is not set. Mail links (sign-up, password reset) and passkeys are off until it is: set PUBLIC_URL=https://<your site> in .env and restart.";

export class PublicUrlError extends Error {
  constructor() {
    super(PUBLIC_URL_MISSING);
  }
}

/** PUBLIC_URL without a trailing slash, or null when unset or not an http(s) URL. */
export function configuredPublicUrl(): string | null {
  const env = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!env) return null;
  try {
    const u = new URL(env);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin + u.pathname.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * The site's public address for links in mail, share links and the passkey relying party:
 * PUBLIC_URL, never a request header (a forged Host or X-Forwarded-Host would otherwise
 * point a reset link at someone else's site). In production (NODE_ENV=production) without
 * PUBLIC_URL this throws PublicUrlError: the mail isn't sent and admin health shows why.
 * In development it falls back to http://localhost:<PORT>. `_req` is unused, kept so
 * callers needn't change.
 */
export function publicUrl(_req?: Request): string {
  const env = configuredPublicUrl();
  if (env) return env;
  if (process.env.NODE_ENV === "production") throw new PublicUrlError();
  return `http://localhost:${process.env.PORT || 3000}`;
}

/**
 * The public address for links shown on a page (pairing address, a share link built in the
 * browser): PUBLIC_URL, the localhost fallback in development, or null in production without
 * PUBLIC_URL (the page then shows the visitor's own address, which is only theirs to see).
 */
export function publicBase(): string | null {
  try {
    return publicUrl();
  } catch {
    return null;
  }
}

/** Problems with the site's configuration for admin health ("" when fine). */
export function configProblems(): string[] {
  const out: string[] = [];
  if (!configuredPublicUrl()) out.push(process.env.NODE_ENV === "production" ? PUBLIC_URL_MISSING : "PUBLIC_URL is not set (development: links use localhost).");
  return out;
}

export function verifyMail(to: string, link: string): Mail {
  return {
    to,
    subject: "Confirm your email for Lapboard",
    text: `Welcome to Lapboard.\n\nConfirm this is your email address by opening this link (it works for 48 hours):\n\n${link}\n\nUntil you do, you can look around but can't pair a phone, upload or go live.\n\nIf you didn't make a Lapboard account, ignore this mail.`,
  };
}

/** Sign-up with an address that already has an account: tell its owner, reveal nothing to the form. */
export function signupExistsMail(to: string, base: string): Mail {
  return {
    to,
    subject: "Someone tried to sign up to Lapboard with your email",
    text: `Someone (maybe you) tried to make a Lapboard account with this email address, but it already has one.\n\nSign in: ${base}/login\nForgot the password? ${base}/forgot\n\nIf it wasn't you, you can ignore this mail; nothing was changed.`,
  };
}
