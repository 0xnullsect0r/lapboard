/**
 * Mail abuse (docs/spec/accounts.md, "Mail abuse"): in December 2026 bots on Tor exits used
 * sign-up and "forgot password" to send confirmation and reset mail to strangers, including
 * carriers' email-to-SMS gateways. These tests pin each defence: proof-of-work, Tor exits,
 * blocked domains, nothing to unknown or unconfirmed addresses, per-address limits (Gmail dots
 * count as one mailbox), the global hourly cap that holds mail and alerts, and the tidy-up.
 */
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

const PW = "a fine passphrase";
const post = (body: unknown, ip = "10.0.0.1") =>
  new Request("http://lapboard.test/api/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });

async function fresh() {
  process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "lapboard-abuse-"));
  process.env.JWT_SECRET = "abuse-test-secret-".padEnd(48, "x");
  process.env.PUBLIC_URL = "https://lapboard.example";
  delete process.env.SMTP_HOST;
  (await import("@/lib/db")).resetDb();
  (await import("@/lib/ratelimit")).resetLimits();
}
const outbox = async () =>
  (await import("@/lib/db")).all<{ to_addr: string; subject: string; kind: string; sent_at: number | null; held_at: number | null }>(
    "SELECT to_addr, subject, kind, sent_at, held_at FROM outbox ORDER BY id",
  );

/** Solves a challenge the way public/pow-worker.js does (with node:crypto). */
function solve(challenge: string, bits: number): string {
  for (let n = 0; ; n++) {
    const d = createHash("sha256").update(`${challenge}:${n.toString(36)}`).digest();
    let z = 0;
    for (const b of d) {
      if (b === 0) {
        z += 8;
        continue;
      }
      z += Math.clz32(b) - 24;
      break;
    }
    if (z >= bits) return n.toString(36);
  }
}

describe("mail abuse", () => {
  beforeEach(fresh);
  afterEach(() => {
    process.env.POW_BITS = "0";
    process.env.TOR_BLOCK = "false";
    delete process.env.MAIL_HOURLY_CAP;
    globalThis.__lapTor = undefined;
  });

  it("sign-up and forgot need a solved, unspent proof-of-work challenge", async () => {
    process.env.POW_BITS = "10";
    const { GET } = await import("@/app/api/auth/pow/route");
    const signup = await import("@/app/api/auth/signup/route");
    expect((await signup.POST(post({ email: "a@x.test", password: PW }))).status).toBe(400);
    const c = (await (await GET(new Request("http://lapboard.test/api/auth/pow?for=signup"))).json()) as { challenge: string; bits: number };
    expect(c.bits).toBe(10);
    expect((await signup.POST(post({ email: "a@x.test", password: PW, pow: c.challenge, nonce: "nope" }))).status).toBe(400);
    const nonce = solve(c.challenge, 10);
    expect((await signup.POST(post({ email: "a@x.test", password: PW, pow: c.challenge, nonce }))).status).toBe(200);
    // spent: the same solution doesn't work twice
    expect((await signup.POST(post({ email: "b@x.test", password: PW, pow: c.challenge, nonce }, "10.0.0.2"))).status).toBe(400);
    // a sign-up challenge doesn't open the forgot form
    const c2 = (await (await GET(new Request("http://lapboard.test/api/auth/pow?for=signup"))).json()) as { challenge: string };
    const forgot = await import("@/app/api/auth/forgot/route");
    expect((await forgot.POST(post({ email: "a@x.test", pow: c2.challenge, nonce: solve(c2.challenge, 10) }))).status).toBe(400);
  });

  it("refuses Tor exits on sign-up, forgot and the challenge", async () => {
    process.env.TOR_BLOCK = "true";
    const { setTorExits } = await import("@/lib/tor");
    setTorExits(["185.220.101.33"]);
    const signup = await import("@/app/api/auth/signup/route");
    const forgot = await import("@/app/api/auth/forgot/route");
    const { GET } = await import("@/app/api/auth/pow/route");
    expect((await signup.POST(post({ email: "a@x.test", password: PW }, "185.220.101.33"))).status).toBe(403);
    expect((await forgot.POST(post({ email: "a@x.test" }, "185.220.101.33"))).status).toBe(403);
    expect((await GET(new Request("http://lapboard.test/api/auth/pow", { headers: { "x-forwarded-for": "185.220.101.33" } }))).status).toBe(403);
    expect((await signup.POST(post({ email: "a@x.test", password: PW }, "203.0.113.7"))).status).toBe(200);
    expect(await outbox()).toHaveLength(1);
  });

  it("never mails a text-message gateway or a throwaway inbox", async () => {
    const signup = await import("@/app/api/auth/signup/route");
    for (const email of ["5551234567@vtext.com", "x@tmomail.net", "y@mailinator.com", "z@sub.yopmail.com"])
      expect((await signup.POST(post({ email, password: PW }, `10.1.0.${email.length}`))).status).toBe(400);
    const { queueMail } = await import("@/lib/mail");
    expect(queueMail({ to: "5551234567@txt.att.net", subject: "s", text: "t" })).toBe(0);
    expect(await outbox()).toHaveLength(0);
  });

  it("forgot mails only a confirmed account; unknown and unconfirmed addresses get nothing, and the answer is the same", async () => {
    const { createUser } = await import("@/lib/users");
    await createUser({ email: "ok@x.test", password: PW, verified: true });
    await createUser({ email: "new@x.test", password: PW });
    const forgot = await import("@/app/api/auth/forgot/route");
    const answers = await Promise.all(["ok@x.test", "new@x.test", "nobody@x.test"].map(async (email, i) => (await forgot.POST(post({ email }, `10.2.0.${i}`))).json()));
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect((await outbox()).map((m) => [m.to_addr, m.kind])).toEqual([["ok@x.test", "reset"]]);
  });

  it("an unconfirmed address gets only its confirmation link, at most twice a day, and dotted Gmail is one mailbox", async () => {
    const signup = await import("@/app/api/auth/signup/route");
    expect((await signup.POST(post({ email: "victim@gmail.com", password: PW }, "10.3.0.1"))).status).toBe(200);
    // again, from elsewhere: no second mail (the address isn't confirmed)
    expect((await signup.POST(post({ email: "victim@gmail.com", password: PW }, "10.3.0.2"))).status).toBe(200);
    // dotted and +tag variants are new accounts but the same mailbox
    for (const [i, email] of ["v.ictim@gmail.com", "vic.tim+x@googlemail.com", "v.i.c.t.i.m@gmail.com"].entries())
      expect((await signup.POST(post({ email, password: PW }, `10.3.1.${i}`))).status).toBe(200);
    const mails = await outbox();
    expect(mails.length).toBe(2); // the per-address hourly limit (2) counts the mailbox, not the spelling
    // nothing but confirmation links to an unconfirmed account
    const { queueMail } = await import("@/lib/mail");
    expect(queueMail({ to: "victim@gmail.com", subject: "notice", text: "t" })).toBe(0);
  });

  it("the hourly cap holds mail, alerts once, and an admin can release it", async () => {
    process.env.MAIL_HOURLY_CAP = "2";
    const mail = await import("@/lib/mail");
    const sent: string[] = [];
    mail.setMailTransport(async (m) => void sent.push(m.to));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 4; i++) mail.queueMail({ to: `p${i}@x.test`, subject: "s", text: "t" });
    await mail.sendDue();
    await mail.sendDue();
    expect(sent).toEqual(["p0@x.test", "p1@x.test"]);
    expect((await outbox()).filter((m) => m.held_at != null)).toHaveLength(2);
    expect(mail.outboxStats().held).toBe(2);
    expect(err.mock.calls.filter((c) => String(c[0]).includes("HOURLY CAP")).length).toBe(1);
    const { all } = await import("@/lib/db");
    expect(all("SELECT 1 FROM audit WHERE action = 'mail.cap_reached'")).toHaveLength(1);
    process.env.MAIL_HOURLY_CAP = "10";
    expect(mail.releaseHeld()).toBe(2);
    await mail.sendDue();
    expect(sent).toHaveLength(4);
    err.mockRestore();
    mail.setMailTransport(null);
  });

  it("deleting an account doesn't reset the per-address limits; never-confirmed empty accounts go after 7 days", async () => {
    const { createUser, findUserByEmail } = await import("@/lib/users");
    const { deleteAccount } = await import("@/lib/account");
    const { queueMail, mailHousekeeping } = await import("@/lib/mail");
    const { run, now } = await import("@/lib/db");
    const u = await createUser({ email: "d@x.test", password: PW });
    expect(queueMail({ to: "d@x.test", subject: "c", text: "t" }, "verify")).toBeGreaterThan(0);
    expect(queueMail({ to: "d@x.test", subject: "c", text: "t" }, "verify")).toBeGreaterThan(0);
    deleteAccount(u.id);
    expect(queueMail({ to: "d@x.test", subject: "c", text: "t" }, "verify")).toBe(0);

    const old = await createUser({ email: "old@x.test", password: PW });
    const kept = await createUser({ email: "kept@x.test", password: PW, verified: true });
    run("UPDATE users SET created_at = ? WHERE id IN (?, ?)", now() - 8 * 86400, old.id, kept.id);
    expect(mailHousekeeping().accounts).toBe(1);
    expect(findUserByEmail("old@x.test")).toBeNull();
    expect(findUserByEmail("kept@x.test")).not.toBeNull();
  });
});
