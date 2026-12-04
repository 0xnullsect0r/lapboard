"use client";

import { useState } from "react";
import { AuthForm, postJson } from "@/components/AuthForm";

export function ForgotForm() {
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
        const { ok, data } = await postJson("/api/auth/forgot", { email: v.email });
        if (!ok) return String(data.error ?? "Something went wrong.");
        setDone(String(data.message));
        return null;
      }}
    />
  );
}
