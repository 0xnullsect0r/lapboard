/**
 * Server start-up hooks. The web process runs the hourly raw-video retention job
 * (lib/quota.ts) and the mail loop; request errors are kept for admin health.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startRetention } = await import("@/lib/quota");
  const { startMailer } = await import("@/lib/mail");
  startRetention();
  startMailer();
}

export async function onRequestError(err: unknown, request: { path: string; method: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { recordError } = await import("@/lib/server-errors");
  recordError({
    at: Math.floor(Date.now() / 1000),
    path: request.path,
    method: request.method,
    message: err instanceof Error ? err.message : String(err),
  });
}
