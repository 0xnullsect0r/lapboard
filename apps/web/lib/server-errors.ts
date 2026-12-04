/**
 * The last server errors, in memory, for admin health. instrumentation.ts feeds it
 * from Next's onRequestError; it empties on restart (the container log keeps the rest).
 */
export interface ServerError {
  at: number;
  path: string;
  method: string;
  message: string;
}

const MAX = 50;

declare global {
  var __lapErrors: ServerError[] | undefined;
}

export function recordError(e: ServerError) {
  const xs = (globalThis.__lapErrors ??= []);
  xs.push({ ...e, message: e.message.slice(0, 500), path: e.path.slice(0, 200) });
  if (xs.length > MAX) xs.splice(0, xs.length - MAX);
}

export const recentErrors = (): ServerError[] => [...(globalThis.__lapErrors ?? [])].reverse();
