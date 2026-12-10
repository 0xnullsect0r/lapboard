import "server-only";
import { all, now, one, run } from "@/lib/db";

/**
 * Mail (docs/spec/accounts.md, "Mail"). Everything goes through the `outbox`
 * table: queueMail() writes a row, a loop in the web process sends due rows.
 * A mail outage delays a message rather than losing it, and a request never
 * waits on the mail server.
 *
 * SMTP comes from SMTP_HOST, SMTP_PORT (587 = STARTTLS), SMTP_USER, SMTP_PASS
 * and MAIL_FROM. Without SMTP_HOST (self-host, dev) each mail is written to the
 * server log instead, links included, and marked sent.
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

export function queueMail(m: Mail): number {
  const t = now();
  const id = Number(
    run(
      "INSERT INTO outbox (to_addr, subject, text, html, created_at, next_at) VALUES (?, ?, ?, ?, ?, ?)",
      oneLine(m.to).slice(0, 254),
      oneLine(m.subject).slice(0, 200),
      m.text,
      m.html ?? null,
      t,
      t,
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
      "SELECT id, to_addr, subject, text, html, attempts, created_at FROM outbox WHERE sent_at IS NULL AND failed_at IS NULL AND next_at <= ? ORDER BY id LIMIT ?",
      t,
      BATCH,
    );
    for (const r of rows) {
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

/** Starts the once-a-minute send loop (idempotent). */
export function startMailer() {
  const st = state();
  if (st.timer || process.env.VITEST) return;
  st.timer = setInterval(() => void sendDue().catch((e) => console.error("[mail] loop", e)), 60_000);
  st.timer.unref?.();
}

export const outboxStats = () =>
  one<{ pending: number; failed: number }>(
    "SELECT SUM(sent_at IS NULL AND failed_at IS NULL) AS pending, SUM(failed_at IS NOT NULL) AS failed FROM outbox",
  ) ?? { pending: 0, failed: 0 };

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
