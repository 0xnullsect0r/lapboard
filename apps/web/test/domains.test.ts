/**
 * Two domains, one instance (README, "Two domains"): PUBLIC_URL drives every link, pages name
 * it as canonical, redirects never carry the request's host, and passkeys keep their RP ID
 * (lapboard.nullsect0r.dev) while lapboard.aricummings.com is a related origin.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const headerStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers([...headerStore]),
  cookies: async () => ({ get: () => undefined }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  headerStore.clear();
});

describe("relying party", () => {
  it("on the Lapboard hosts: RP ID lapboard.nullsect0r.dev, both origins, aricummings.com related", async () => {
    vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
    const { relyingParty } = await import("@/lib/passkeys");
    const rp = relyingParty();
    expect(rp.rpID).toBe("lapboard.nullsect0r.dev");
    expect(rp.origins.sort()).toEqual(["https://lapboard.aricummings.com", "https://lapboard.nullsect0r.dev"]);
    expect(rp.related).toEqual(["https://lapboard.aricummings.com"]);
    // the old PUBLIC_URL gives the same relying party
    vi.stubEnv("PUBLIC_URL", "https://lapboard.nullsect0r.dev");
    expect(relyingParty().rpID).toBe("lapboard.nullsect0r.dev");
  });

  it("the request's Host never changes it", async () => {
    vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
    const { relyingParty } = await import("@/lib/passkeys");
    const forged = new Request("https://evil.example/api/auth/passkey/options", { headers: { host: "evil.example", "x-forwarded-host": "evil.example" } });
    expect(JSON.stringify(relyingParty(forged))).not.toContain("evil");
  });

  it("is configurable by env", async () => {
    vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
    vi.stubEnv("WEBAUTHN_RP_ID", "example.org");
    vi.stubEnv("WEBAUTHN_ORIGINS", "https://a.example.org, https://b.example.org/");
    vi.stubEnv("WEBAUTHN_RELATED_ORIGINS", "none");
    const { relyingParty } = await import("@/lib/passkeys");
    expect(relyingParty()).toMatchObject({ rpID: "example.org", origins: ["https://a.example.org", "https://b.example.org"], related: [] });
  });

  it("empty variables (as compose passes them) mean the defaults", async () => {
    vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
    for (const k of ["WEBAUTHN_RP_ID", "WEBAUTHN_ORIGINS", "WEBAUTHN_RELATED_ORIGINS"]) vi.stubEnv(k, "");
    const { relyingParty } = await import("@/lib/passkeys");
    expect(relyingParty()).toMatchObject({ rpID: "lapboard.nullsect0r.dev", related: ["https://lapboard.aricummings.com"] });
  });

  it("another self-hosted install keeps PUBLIC_URL's host, as before", async () => {
    vi.stubEnv("PUBLIC_URL", "https://laps.example.net");
    const { relyingParty } = await import("@/lib/passkeys");
    expect(relyingParty()).toMatchObject({ rpID: "laps.example.net", origins: ["https://laps.example.net"], related: [] });
  });
});

describe("GET /.well-known/webauthn", () => {
  it("lists the related origin as JSON", async () => {
    vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
    const { GET } = await import("@/app/.well-known/webauthn/route");
    const r = GET();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await r.json()).toEqual({ origins: ["https://lapboard.aricummings.com"] });
  });

  it("is 404 where nothing is related", async () => {
    vi.stubEnv("PUBLIC_URL", "https://laps.example.net");
    const { GET } = await import("@/app/.well-known/webauthn/route");
    expect(GET().status).toBe(404);
  });

  it("is open without a session", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const r = await proxy(new NextRequest("https://lapboard.nullsect0r.dev/.well-known/webauthn"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("canonical address", () => {
  it("every page names PUBLIC_URL with the request's path, whatever the host", async () => {
    vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
    headerStore.set("host", "lapboard.nullsect0r.dev");
    headerStore.set("x-lb-path", "/sessions/Log-1");
    const { generateMetadata } = await import("@/app/layout");
    expect((await generateMetadata()).alternates?.canonical).toBe("https://lapboard.aricummings.com/sessions/Log-1");
  });

  it("the proxy passes the path on (never a client's copy)", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const r = await proxy(new NextRequest("https://lapboard.nullsect0r.dev/privacy?x=1", { headers: { "x-lb-path": "//evil.example/" } }));
    expect(r.headers.get("x-middleware-request-x-lb-path")).toBe("/privacy");
  });

  it("redirects never carry the Host header: PUBLIC_URL, or a bare path without one", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const r = await proxy(new NextRequest("https://evil.example/account?tab=1", { headers: { host: "evil.example" } }));
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toBe("/login?next=%2Faccount%3Ftab%3D1");
    // Next 16.5 needs an absolute Location from the proxy: it comes from PUBLIC_URL, never the Host
    vi.stubEnv("PUBLIC_URL", "https://lapboard.aricummings.com");
    const r2 = await proxy(new NextRequest("https://evil.example/account?tab=1", { headers: { host: "evil.example", "x-forwarded-host": "evil.example" } }));
    expect(r2.headers.get("location")).toBe("https://lapboard.aricummings.com/login?next=%2Faccount%3Ftab%3D1");
  });
});
