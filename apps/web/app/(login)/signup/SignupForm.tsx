"use client";

import { useState } from "react";
import { powSupply } from "@/components/pow";
import { AuthForm, postJson } from "@/components/AuthForm";

export function SignupForm() {
  // the anti-spam check (lib/pow.ts) starts as the form appears, so it is usually done by Submit
  const [nextPow] = useState(() => (typeof window === "undefined" ? null : powSupply("signup")));
  const [sent, setSent] = useState<string | null>(null);
  return (
    <AuthForm
      title="Create a free account"
      intro="Lap times, sectors, live timing and overlay videos from your phone. Free, every feature."
      submit="Create account"
      fields={[
        { name: "email", label: "Email", type: "email", autoComplete: "email" },
        { name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 10 characters. A passphrase works well." },
        { name: "name", label: "Name (optional)", type: "text", autoComplete: "name" },
      ]}
      done={
        sent && (
          <>
            <p>
              Check your email: if <b className="font-medium">{sent}</b> can get an account, a link to confirm it is on its way (it works for 48 hours).
            </p>
            <p className="mt-4">
              Then <a href="/login">sign in</a>.
            </p>
          </>
        )
      }
      footer={
        <>
          Already have an account? <a href="/login">Sign in</a>
        </>
      }
      onSubmit={async (v) => {
        let pow;
        try {
          pow = await (nextPow ?? powSupply("signup"))();
        } catch (e) {
          return e instanceof Error ? e.message : "The form's anti-spam check failed. Reload the page and try again.";
        }
        const { ok, data } = await postJson("/api/auth/signup", { ...pow, email: v.email, password: v.password, name: v.name || undefined });
        if (!ok) return String(data.error ?? "Sign-up failed.");
        setSent(v.email);
        return null;
      }}
    />
  );
}
