import type { Metadata } from "next";
import { Wordmark } from "@/components/ui";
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
    <div className="flex min-h-dvh flex-col">
      <header className="px-5 py-5 sm:px-8">
        <Wordmark />
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pb-16 pt-[8vh] sm:items-center sm:pt-0">
        <div className="w-full max-w-sm text-sm leading-relaxed [&_a]:font-medium [&_a]:text-accent">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{r ? "Email confirmed" : "This link doesn't work"}</h1>
          <p className="mt-3 text-muted">
            {r
              ? "You can now pair the Lapboard app, upload recordings and go live."
              : "It may have been used already, or it is more than 48 hours old. Sign in and use Resend on the banner to get a new one."}
          </p>
          <p className="mt-6">{signedIn ? <a href="/">Go to your board</a> : <a href="/login">Sign in</a>}</p>
        </div>
      </main>
    </div>
  );
}
