import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getUser } from "@/lib/session";
import { needsSetup } from "@/lib/users";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in · Lapboard" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (needsSetup()) redirect("/setup");
  if (await getUser()) redirect("/");
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
