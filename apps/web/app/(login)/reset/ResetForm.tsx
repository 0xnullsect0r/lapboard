"use client";

import { useState } from "react";
import { AuthForm, postJson } from "@/components/AuthForm";

export function ResetForm({ token }: { token: string }) {
  const [done, setDone] = useState<string | null>(null);
  if (!token)
    return (
      <AuthForm
        title="This link doesn't work"
        fields={[]}
        submit=""
        onSubmit={async () => null}
        done={
          <p>
            The reset link is incomplete. <a href="/forgot">Ask for a new one</a>.
          </p>
        }
      />
    );
  return (
    <AuthForm
      title="Choose a new password"
      intro="At least 10 characters. Every browser signed in to your account will be signed out."
      submit="Set the new password"
      fields={[
        { name: "password", label: "New password", type: "password", autoComplete: "new-password" },
        { name: "confirm", label: "Type it again", type: "password", autoComplete: "new-password" },
      ]}
      done={
        done && (
          <p>
            {done} <a href="/login">Sign in</a>
          </p>
        )
      }
      footer={!done && <a href="/forgot">Ask for a new link</a>}
      onSubmit={async (v) => {
        if (v.password !== v.confirm) return "The two passwords don't match.";
        const { ok, data } = await postJson("/api/auth/reset", { token, password: v.password });
        if (!ok) return String(data.error ?? "Something went wrong.");
        setDone(String(data.message));
        return null;
      }}
    />
  );
}
