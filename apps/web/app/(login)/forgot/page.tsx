import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/session";
import { ForgotForm } from "./ForgotForm";

export const metadata: Metadata = { title: "Forgot password · Lapboard" };
export const dynamic = "force-dynamic";

export default async function ForgotPage() {
  if (await getUser()) redirect("/account");
  return <ForgotForm />;
}
