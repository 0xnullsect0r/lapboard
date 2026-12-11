/** The CrossNav's project list: read from the main site, cached, normalised, with a fallback. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_PROJECTS } from "@/vendor/brand/projects";

const ok = (projects: unknown) => async () => new Response(JSON.stringify({ projects }), { headers: { "content-type": "application/json" } });

describe("projects()", () => {
  afterEach(async () => {
    (await import("@/lib/projects")).resetProjects();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("PROJECTS_URL=off never fetches and gives the baked-in list", async () => {
    const { projects } = await import("@/lib/projects");
    const f = vi.fn();
    expect(await projects(f as unknown as typeof fetch)).toEqual([...FALLBACK_PROJECTS]);
    expect(f).not.toHaveBeenCalled();
  });

  it("reads the live list once, keeps it 10 minutes, and drops entries that aren't known https sites", async () => {
    vi.stubEnv("PROJECTS_URL", "https://www.aricummings.com/api/projects");
    const { projects } = await import("@/lib/projects");
    const f = vi.fn(ok([
      { slug: "lapboard", name: "Lapboard", url: "https://lapboard.aricummings.com", line: "x", status: "closed test" },
      { slug: "evil", name: "Evil", url: "https://evil.example", line: "", status: "" },
      { slug: "aetheris", name: "Aetheris", url: "http://aetheris.aricummings.com", line: "", status: "" },
    ]));
    const list = await projects(f as unknown as typeof fetch);
    expect(list.map((p) => p.slug)).toEqual(["lapboard"]);
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as unknown[])[0]).toBe("https://www.aricummings.com/api/projects");
    await projects(f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("falls back to the baked-in list when the main site can't be read", async () => {
    vi.stubEnv("PROJECTS_URL", "https://www.aricummings.com/api/projects");
    const { projects } = await import("@/lib/projects");
    const f = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await projects(f as unknown as typeof fetch)).toEqual([...FALLBACK_PROJECTS]);
  });
});
