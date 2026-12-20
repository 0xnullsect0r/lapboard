import "server-only";
import { gunzipSync, gzipSync } from "node:zlib";
import { run } from "@/lib/db";

/**
 * traces.data is JSON (enc 'json'), or for sim sessions, whose traces carry world coordinates and
 * many channels, base64 of gzipped JSON (enc 'gzip'). Every reader goes through decodeTrace.
 */
export function decodeTrace<T = unknown>(data: string, enc?: string | null): T {
  if (enc === "gzip") return JSON.parse(gunzipSync(Buffer.from(data, "base64")).toString("utf8")) as T;
  return JSON.parse(data) as T;
}

export function writeTrace(sessionId: string, trace: unknown, gzip = false) {
  const json = JSON.stringify(trace);
  if (gzip) run("INSERT OR REPLACE INTO traces (session_id, data, enc) VALUES (?, ?, 'gzip')", sessionId, gzipSync(json, { level: 6 }).toString("base64"));
  else run("INSERT OR REPLACE INTO traces (session_id, data, enc) VALUES (?, ?, 'json')", sessionId, json);
}
