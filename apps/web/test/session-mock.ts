/**
 * A stand-in for lib/session in tests that are about something else: the
 * "signed-in user" is whatever authState.user holds. Use it with
 *   vi.mock("@/lib/session", () => import("./session-mock").then((m) => m.sessionModule()));
 * The IDOR suite (idor.test.ts) uses the real lib/session with signed cookies instead.
 */
import type { User } from "@/lib/users";

export const authState: { user: User | null } = { user: null };

/** Signs in as user `id` (the row must exist). */
export async function signInAs(id: number) {
  const { getUserById } = await import("@/lib/users");
  authState.user = getUserById(id);
  if (!authState.user) throw new Error(`no user ${id}`);
}

export async function sessionModule() {
  const { NextResponse } = await import("next/server");
  const UNVERIFIED_MESSAGE = "Please verify your email address first.";
  const unauthorized = () => NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const unverified = () => NextResponse.json({ error: UNVERIFIED_MESSAGE, code: "email_unverified" }, { status: 403 });
  return {
    UNVERIFIED_MESSAGE,
    unverified,
    getUser: async () => authState.user,
    requireUser: async () => authState.user ?? unauthorized(),
    requireVerifiedUser: async () => (!authState.user ? unauthorized() : authState.user.email_verified_at == null ? unverified() : authState.user),
    requireAdmin: async () => (authState.user?.role === "admin" ? authState.user : unauthorized()),
    pageUser: async () => {
      if (!authState.user) throw new Error("redirect /login");
      return authState.user;
    },
    issueSession: async (res: Response) => res,
  };
}
