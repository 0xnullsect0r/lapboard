"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthForm, postJson } from "@/components/AuthForm";
import { getAssertion, passkeysSupported } from "@/components/passkey-client";
import { btnGhost, linkCls } from "@/components/styles";
import { Icon } from "@/components/ui";
import { safeNext } from "@/lib/safe-next";

type Second = { totp: boolean; passkey: boolean };

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [second, setSecond] = useState<Second | null>(null);
  const [pkErr, setPkErr] = useState<string | null>(null);
  const [pkBusy, setPkBusy] = useState(false);
  const [canPasskey, setCanPasskey] = useState(false);
  useEffect(() => setCanPasskey(passkeysSupported()), []);

  const done = () => {
    const next = params.get("next");
    router.replace(safeNext(next, window.location.origin));
    router.refresh();
  };

  async function passkey(purpose: "login" | "second") {
    setPkBusy(true);
    setPkErr(null);
    const a = await getAssertion("/api/auth/passkey/options", { purpose }).catch(() => ({ error: "Network error. Is the server reachable?" }));
    if ("error" in a) {
      setPkBusy(false);
      setPkErr(a.error);
      if ("restart" in a && a.restart) setSecond(null);
      return;
    }
    const { ok, data } = await postJson("/api/auth/passkey/verify", { purpose, response: a.response });
    setPkBusy(false);
    if (ok) return done();
    setPkErr(String(data.error ?? "The passkey didn't work."));
    if (data.restart) setSecond(null);
  }

  const passkeyButton = (purpose: "login" | "second", label: string) =>
    canPasskey && (
      <div className="grid gap-2">
        <button type="button" className={`${btnGhost} min-h-11 w-full`} disabled={pkBusy} onClick={() => passkey(purpose)}>
          {pkBusy ? "Waiting for the passkey…" : label}
        </button>
        {pkErr && (
          <p role="alert" className="flex items-start gap-2 text-sm text-danger">
            <Icon name="alert" size={17} className="mt-px" />
            {pkErr}
          </p>
        )}
      </div>
    );

  if (second) {
    return (
      <AuthForm
        key="second"
        title="Two-step sign-in"
        intro={
          second.totp
            ? "Enter the 6-digit code from your authenticator app, or one of your recovery codes."
            : "Use your passkey, or enter one of your recovery codes."
        }
        submit="Continue"
        fields={[{ name: "code", label: second.totp ? "Code" : "Recovery code", type: "text", autoComplete: "one-time-code" }]}
        footer={
          <div className="grid gap-4">
            {second.passkey && passkeyButton("second", "Use a passkey instead")}
            <button type="button" className={linkCls + " justify-self-start"} onClick={() => setSecond(null)}>
              Start over
            </button>
          </div>
        }
        onSubmit={async (v) => {
          const { ok, data } = await postJson("/api/auth/login/second", { code: v.code });
          if (ok) {
            done();
            return null;
          }
          if (data.restart) setSecond(null);
          return String(data.error ?? "That code didn't work.");
        }}
      />
    );
  }

  return (
    <AuthForm
      key="password"
      title="Sign in"
      intro={params.get("deleted") ? "Your account has been deleted." : "Your lap times, sectors and overlay videos."}
      submit="Sign in"
      fields={[
        { name: "email", label: "Email", type: "email", autoComplete: "username webauthn" },
        { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
      ]}
      footer={
        <div className="grid gap-5">
          {canPasskey && (
            <div className="grid gap-3">
              <div className="flex items-center gap-3 text-xs text-label">
                <span className="h-px flex-1 bg-line" />
                or
                <span className="h-px flex-1 bg-line" />
              </div>
              {passkeyButton("login", "Sign in with a passkey")}
            </div>
          )}
          <p>
            <a href="/forgot">Forgot your password?</a>
          </p>
          <p>
            No account? <a href="/signup">Create one free</a>
          </p>
        </div>
      }
      onSubmit={async (v) => {
        const { ok, data } = await postJson("/api/auth/login", { email: v.email, password: v.password });
        if (!ok) return String(data.error ?? "Sign-in failed.");
        if (data.second) {
          setPkErr(null);
          setSecond(data.second as Second);
          return null;
        }
        done();
        return null;
      }}
    />
  );
}
