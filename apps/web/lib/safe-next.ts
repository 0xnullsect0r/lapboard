/**
 * Where to go after signing in (?next=). Only a path on this site: it must start with
 * one "/" (not "//" or "/\", which browsers read as another host), contain no control
 * characters or backslashes, and still resolve to this origin. Anything else is "/".
 * No server imports: the login form uses it.
 */
export function safeNext(next: string | null | undefined, origin: string): string {
  if (!next || next.length > 2000) return "/";
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(next)) return "/";
  try {
    const u = new URL(next, origin);
    if (u.origin !== new URL(origin).origin) return "/";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/";
  }
}
