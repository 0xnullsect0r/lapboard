import type { Metadata } from "next";
import { headers } from "next/headers";
import { Wordmark } from "@/components/ui";
import { confirmEmailChange } from "@/lib/account";
import { publicUrl } from "@/lib/mail";
import { getUser } from "@/lib/session";

export const metadata: Metadata = { title: "Confirm new email · Lapboard", referrer: "no-referrer" };
export const dynamic = "force-dynamic";

/** /confirm-email?token=…: the link sent to a new address. Single use, 48 hours. */
export default async function ConfirmEmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const token = typeof q.token === "string" ? q.token : "";
  const h = await headers();
  const base = publicUrl(new Request("http://localhost/", { headers: new Headers(h) }));
  const r = token ? confirmEmailChange(token, base) : { error: "invalid" as const };
  const ok = "uid" in r;
  const signedIn = !!(await getUser());
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-5 py-5 sm:px-8">
        <Wordmark />
      </header>
      <main className="flex flex-1 items-start justify-center px-5 pb-16 pt-[8vh] sm:items-center sm:pt-0">
        <div className="w-full max-w-sm text-sm leading-relaxed [&_a]:font-medium [&_a]:text-accent">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.01em]">{ok ? "Email changed" : "This link doesn't work"}</h1>
          <p className="mt-3 text-muted">
            {ok
              ? "This is now the email address of your Lapboard account. Sign in with it from now on."
              : "error" in r && r.error === "taken"
                ? "That address now belongs to another Lapboard account, so nothing was changed."
                : "It may have been used already, or it is more than 48 hours old. Ask for the change again on your Account page."}
          </p>
          <p className="mt-6">{signedIn ? <a href="/account">Go to your account</a> : <a href="/login">Sign in</a>}</p>
        </div>
      </main>
    </div>
  );
}
