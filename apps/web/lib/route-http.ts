import "server-only";
import { NextResponse } from "next/server";
import { putRoute } from "@/lib/route-store";
import { RouteError, RouteInput } from "@/lib/routes";
import { issueText } from "@/lib/trackdef";

/** Route PUT bodies: 200 000 points of JSON fit well inside this. */
export const MAX_ROUTE_BYTES = 12 * 1024 * 1024;

export const trackIdOf = async (ctx: { params: Promise<{ id: string }> }) => Number((await ctx.params).id);

/** Reads at most `max` bytes of the body as JSON: undefined when too large, null when not JSON. */
export async function readJson(req: Request, max = MAX_ROUTE_BYTES): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > max) return undefined;
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

export function routeFail(e: unknown) {
  if (e instanceof RouteError) return NextResponse.json({ error: e.message }, { status: e.status });
  throw e;
}

/** PUT { points, roadNames?, sideRoads?, source } → { route }: shared by the cookie and device routes. */
export async function handlePut(req: Request, uid: number, id: number) {
  const json = await readJson(req);
  if (json === undefined) return NextResponse.json({ error: "route too large" }, { status: 413 });
  const body = RouteInput.safeParse(json);
  if (!body.success) return NextResponse.json({ error: issueText(body.error) }, { status: 400 });
  try {
    return NextResponse.json({ route: putRoute(uid, id, body.data) });
  } catch (e) {
    return routeFail(e);
  }
}
