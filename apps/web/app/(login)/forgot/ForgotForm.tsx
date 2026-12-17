"use client";

import { useState } from "react";
import { powSupply } from "@/components/pow";
import { AuthForm, postJson } from "@/components/AuthForm";

export function ForgotForm() {
  // the anti-spam check (lib/pow.ts) starts as the form appears, so it is usually done by Submit
  const [nextPow] = useState(() => (typeof window === "undefined" ? null : powSupply("forgot")));
  const [done, setDone] = useState<string | null>(null);
  return (
    <AuthForm
      title="Forgot your password?"
      intro="Enter the email you sign in with. We'll send a link to choose a new password."
      submit="Send the link"
      fields={[{ name: "email", label: "Email", type: "email", autoComplete: "username" }]}
      done={done && <p>{done}</p>}
      footer={<a href="/login">Back to sign in</a>}
      onSubmit={async (v) => {
        let pow;
        try {
          pow = await (nextPow ?? powSupply("forgot"))();
        } catch (e) {
          return e instanceof Error ? e.message : "The form's anti-spam check failed. Reload the page and try again.";
        }
        const { ok, data } = await postJson("/api/auth/forgot", { ...pow, email: v.email });
        if (!ok) return String(data.error ?? "Something went wrong.");
        setDone(String(data.message));
        return null;
      }}
    />
  );
}
