/**
 * The closed-test sign-up: /test and /app carry the shared TesterForm, and POST /api/testers
 * relays the JSON unchanged to the main site's tester system with the shared token and the
 * visitor's address, then hands back its status and body (502 when it can't be reached).
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const TOKEN = "tester-relay-token-".padEnd(64, "q");
let server: Server;
let base = "";
let seen: { url: string; headers: IncomingMessage["headers"]; body: string }[] = [];
let reply: { status: number; body: string; hang?: boolean } = { status: 202, body: '{"ok":true}' };

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url ?? "", headers: req.headers, body });
      if (reply.hang) return;
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(reply.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.stubEnv("LAPBOARD_ADMIN_TOKEN", TOKEN);
  vi.stubEnv("ARI_API_INTERNAL", base);
  vi.stubEnv("TRUST_PROXY", "true");
  seen = [];
  reply = { status: 202, body: '{"ok":true}' };
  (await import("@/lib/ratelimit")).resetLimits();
});

const send = async (body: string, headers: Record<string, string> = {}) => {
  const { POST } = await import("@/app/api/testers/route");
  return POST(new Request("https://lapboard.aricummings.com/api/testers", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "198.51.100.7", ...headers }, body }));
};

const form = JSON.stringify({ email: "a@example.com", name: "A", platforms: ["android"], googleAccountEmail: "", appleIdEmail: "", website: "", elapsedMs: 4200 });

describe("POST /api/testers", () => {
  it("forwards the body unchanged with the token and the visitor's address, and relays the answer", async () => {
    const r = await send(form);
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("/internal/projects/lapboard/testers");
    expect(seen[0].body).toBe(form);
    expect(seen[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(seen[0].headers["content-type"]).toBe("application/json");
    expect(seen[0].headers["x-client-ip"]).toBe("198.51.100.7");
  });

  it("relays refusals as they are", async () => {
    reply = { status: 422, body: '{"error":"Fix these","fields":{"email":"bad"}}' };
    const r = await send(form);
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ error: "Fix these", fields: { email: "bad" } });
    reply = { status: 429, body: '{"error":"slow down"}' };
    expect((await send(form)).status).toBe(429);
  });

  it("refuses more than 8 KB, and bodies that aren't a JSON object, without calling upstream", async () => {
    const big = JSON.stringify({ email: "a@example.com", name: "x".repeat(8200) });
    expect((await send(big)).status).toBe(413);
    expect((await send("not json")).status).toBe(400);
    expect((await send("[1,2]")).status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it("502 {code: upstream} when the tester system can't be reached", async () => {
    vi.stubEnv("ARI_API_INTERNAL", "http://127.0.0.1:1");
    const r = await send(form);
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "The sign-up service is not reachable right now.", code: "upstream" });
  });

  it("502 when it doesn't answer within 5 seconds", async () => {
    reply = { status: 200, body: "{}", hang: true };
    const t = Date.now();
    const r = await send(form);
    expect(r.status).toBe(502);
    expect(Date.now() - t).toBeGreaterThanOrEqual(4900);
  }, 10_000);

  it("503 when no token is configured", async () => {
    vi.stubEnv("LAPBOARD_ADMIN_TOKEN", "");
    expect((await send(form)).status).toBe(503);
  });

  it("is open signed out, but not to other sites", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (origin: string) => proxy(new NextRequest("https://lapboard.aricummings.com/api/testers", { method: "POST", headers: { origin, host: "lapboard.aricummings.com" } }));
    expect((await go("https://lapboard.aricummings.com")).headers.get("x-middleware-next")).toBe("1");
    expect((await go("https://evil.example")).status).toBe(403);
    expect((await proxy(new NextRequest("https://lapboard.aricummings.com/test"))).headers.get("x-middleware-next")).toBe("1");
  });
});

describe("the form", () => {
  it("/test and /app (first, above the manual steps) carry the tester form posting to /api/testers, Android only", async () => {
    for (const mod of [import("@/app/(public)/test/page"), import("@/app/(public)/app/page")]) {
      const html = renderToStaticMarkup((await mod).default());
      expect(html).toContain("Join the Lapboard test");
      expect(html).toContain('name="googleAccountEmail"');
      expect(html).not.toContain('name="appleIdEmail"');
    }
    const app = renderToStaticMarkup((await import("@/app/(public)/app/page")).default());
    expect(app.indexOf('name="email"')).toBeLessThan(app.indexOf("lapboard-testers"));
  });
});
