import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/session";
import { needsSetup } from "@/lib/users";
import { SignupForm } from "./SignupForm";

export const metadata: Metadata = { title: "Create an account · Lapboard" };
export const dynamic = "force-dynamic";

export default async function SignupPage() {
  if (needsSetup()) redirect("/setup");
  if (await getUser()) redirect("/");
  return <SignupForm />;
}
