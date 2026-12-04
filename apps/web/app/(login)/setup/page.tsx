import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { needsSetup, setupNeedsToken } from "@/lib/users";
import { SetupForm } from "./SetupForm";

export const metadata: Metadata = { title: "Set up · Lapboard" };
export const dynamic = "force-dynamic";

/** A fresh install: make the first admin. Only while nobody can sign in. */
export default function SetupPage() {
  if (!needsSetup()) redirect("/login");
  return <SetupForm token={setupNeedsToken()} />;
}
