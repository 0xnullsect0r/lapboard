"use client";

import { useRouter } from "next/navigation";
import { AuthForm, postJson, type Field } from "@/components/AuthForm";

/** `token`: this site already has accounts or data, so claiming it needs SETUP_TOKEN from .env. */
export function SetupForm({ token }: { token: boolean }) {
  const router = useRouter();
  const fields: Field[] = [
    { name: "email", label: "Email", type: "email", autoComplete: "username" },
    { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 10 characters. A passphrase works well." },
    { name: "confirm", label: "Confirm password", type: "password", autoComplete: "new-password" },
  ];
  if (token) fields.unshift({ name: "setupToken", label: "Setup token", type: "password", autoComplete: "off", hint: "SETUP_TOKEN from the server's .env file." });
  return (
    <AuthForm
      title="Set up Lapboard"
      intro={
        token
          ? "Nobody can sign in to this Lapboard yet, but it already holds data. Make the first account with the setup token from the server's .env (SETUP_TOKEN): it is the admin, and the stored data becomes its own."
          : "Nobody can sign in to this Lapboard yet. Make the first account: it is the admin, and anything already stored here becomes its own."
      }
      submit="Create admin account"
      fields={fields}
      onSubmit={async (v) => {
        if (v.password !== v.confirm) return "Passwords do not match.";
        const { ok, data } = await postJson("/api/auth/setup", { email: v.email, password: v.password, ...(token ? { setupToken: v.setupToken } : {}) });
        if (!ok) return String(data.error ?? "Could not set up.");
        router.replace("/");
        router.refresh();
        return null;
      }}
    />
  );
}
