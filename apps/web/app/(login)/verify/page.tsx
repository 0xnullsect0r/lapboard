import type { Metadata } from "next";
import { getUser } from "@/lib/session";
import { audit, consumeEmailToken, getUserById, markVerified } from "@/lib/users";

export const metadata: Metadata = { title: "Confirm email · Lapboard", referrer: "no-referrer" };
export const dynamic = "force-dynamic";

/** /verify?token=…: the link from the sign-up mail. Single use, 48 hours. */
export default async function VerifyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const token = typeof q.token === "string" ? q.token : "";
  const r = token ? consumeEmailToken(token, "verify") : null;
  if (r && getUserById(r.userId)) {
    markVerified(r.userId);
    audit("auth.verified", { actor: r.userId, target: r.userId });
  }
  const signedIn = !!(await getUser());
  return (
    <div className="text-[15px] leading-relaxed [&_a]:text-accent-bright [&_a]:underline [&_a]:underline-offset-2">
      <p className="label">Lapboard account</p>
      <h1 className="mt-2 font-mono text-[28px] font-bold leading-[1.1] tracking-[-0.01em]">{r ? "Email confirmed" : "This link doesn't work"}</h1>
          <p className="mt-3 text-paper">
            {r
              ? "You can now pair the Lapboard app, upload recordings and go live."
              : "It may have been used already, or it is more than 48 hours old. Sign in and use Resend on the banner to get a new one."}
          </p>
      <p className="mt-8 border-t border-line pt-6">{signedIn ? <a href="/">Go to your board</a> : <a href="/login">Sign in</a>}</p>
    </div>
  );
}
