"use client";

import { useRouter } from "next/navigation";
import { AuthForm, postJson } from "@/components/AuthForm";

export function FirstRunForm() {
  const router = useRouter();
  return (
    <AuthForm
      title="Replace the default credentials"
      intro={
        <>
          Lapboard still accepts the factory login. Until you replace it, anyone who reaches this address can claim the
          account. Choose the email you will sign in with and a password of at least 10 characters.
        </>
      }
      submit="Save and continue"
      fields={[
        { name: "newEmail", label: "New email", type: "email", autoComplete: "username" },
        {
          name: "newPassword",
          label: "New password",
          type: "password",
          autoComplete: "new-password",
          hint: "At least 10 characters. A passphrase works well.",
        },
        { name: "confirm", label: "Confirm password", type: "password", autoComplete: "new-password" },
      ]}
      onSubmit={async (v) => {
        if (v.newPassword !== v.confirm) return "Passwords do not match.";
        const { ok, data } = await postJson("/api/auth/change", { newEmail: v.newEmail, newPassword: v.newPassword });
        if (!ok) return String(data.error ?? "Could not save credentials.");
        router.replace("/");
        router.refresh();
        return null;
      }}
    />
  );
}
