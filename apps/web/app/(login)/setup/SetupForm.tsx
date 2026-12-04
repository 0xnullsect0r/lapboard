"use client";

import { useRouter } from "next/navigation";
import { AuthForm, postJson } from "@/components/AuthForm";

export function SetupForm() {
  const router = useRouter();
  return (
    <AuthForm
      title="Set up Lapboard"
      intro="Nobody can sign in to this Lapboard yet. Make the first account: it is the admin, and anything already stored here becomes its own."
      submit="Create admin account"
      fields={[
        { name: "email", label: "Email", type: "email", autoComplete: "username" },
        { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 10 characters. A passphrase works well." },
        { name: "confirm", label: "Confirm password", type: "password", autoComplete: "new-password" },
      ]}
      onSubmit={async (v) => {
        if (v.password !== v.confirm) return "Passwords do not match.";
        const { ok, data } = await postJson("/api/auth/setup", { email: v.email, password: v.password });
        if (!ok) return String(data.error ?? "Could not set up.");
        router.replace("/");
        router.refresh();
        return null;
      }}
    />
  );
}
