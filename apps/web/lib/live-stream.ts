import "server-only";
import { liveSnapshot, shareValid, subscribe } from "@/lib/live";

export const HEARTBEAT_MS = 15_000;

export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  // no-transform also stops the Node server's gzip from holding events back
  "Cache-Control": "no-cache, no-transform",
  // Nginx (Proxy Manager): pass each event straight through, don't buffer
  "X-Accel-Buffering": "no",
};

/**
 * The live stream for one viewer: a `snapshot` event, then `points` / `state` /
 * `event` / `ended` / `session` as batches arrive, and a comment every 15 s so
 * proxies keep the connection open. A share-link viewer (share set) is cut off
 * when the token is revoked or expires, and never gets the session link.
 * Everything is released when the client goes away (abort or cancel).
 */
export function liveStream(id: string, o: { share: string | null; signal?: AbortSignal; heartbeatMs?: number }): ReadableStream<Uint8Array> | null {
  const snap = liveSnapshot(id);
  if (!snap) return null;
  const viaShare = o.share != null;
  const enc = new TextEncoder();
  let cleanup = () => {};

  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      let done = false;
      const close = () => {
        cleanup();
        try {
          ctrl.close();
        } catch {}
      };
      const write = (s: string) => {
        if (done) return;
        try {
          ctrl.enqueue(enc.encode(s));
        } catch {
          cleanup();
        }
      };
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

      write("retry: 3000\n\n");
      send("snapshot", viaShare ? { ...snap, sessionId: null } : snap);
      const unsub = subscribe(id, (m) => {
        if (m.event === "revoked") {
          if (viaShare) close();
          return;
        }
        if (m.event === "session" && viaShare) return;
        send(m.event, m.data);
      });
      const hb = setInterval(() => {
        if (viaShare && !shareValid(id, o.share)) return close();
        write(": hb\n\n");
      }, o.heartbeatMs ?? HEARTBEAT_MS);
      const onAbort = () => close();
      cleanup = () => {
        if (done) return;
        done = true;
        clearInterval(hb);
        unsub();
        o.signal?.removeEventListener("abort", onAbort);
      };
      if (o.signal?.aborted) return close();
      o.signal?.addEventListener("abort", onAbort);
    },
    cancel() {
      cleanup();
    },
  });
}
