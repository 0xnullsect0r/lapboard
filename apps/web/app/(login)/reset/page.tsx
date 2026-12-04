import type { Metadata } from "next";
import { ResetForm } from "./ResetForm";

export const metadata: Metadata = { title: "Choose a new password · Lapboard", referrer: "no-referrer" };
export const dynamic = "force-dynamic";

/** /reset?token=…: the link from the reset mail. The token is spent by the form's POST, not by opening the page. */
export default async function ResetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  return <ResetForm token={typeof q.token === "string" ? q.token : ""} />;
}
