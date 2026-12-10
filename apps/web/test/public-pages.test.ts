/**
 * The public pages for the Google Play release: /app (closed-test instructions), /privacy and
 * /terms (final, no draft banner or placeholders), /delete-account (Play's account-deletion URL),
 * the proxy letting them through signed out, and where the "Get the Android app" banner shows.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const render = async (mod: Promise<{ default: () => unknown }>) => renderToStaticMarkup((await mod).default() as React.ReactElement);

describe("public pages render signed out", () => {
  it("/app: three steps with the group, opt-in and listing links, the APK, and the FAQ", async () => {
    const html = await render(import("@/app/(public)/app/page"));
    expect(html).toContain("Get the Lapboard app");
    expect(html).toContain("closed test");
    expect(html).toContain('href="https://groups.google.com/g/lapboard-testers"');
    expect(html).toContain('href="https://play.google.com/apps/testing/dev.nullsect0r.lapboard"');
    expect(html).toContain('href="https://play.google.com/store/apps/details?id=dev.nullsect0r.lapboard"');
    expect(html).toContain('href="https://github.com/0xnullsect0r/lapboard/releases/latest"');
    expect(html).toContain("14 days");
    expect(html).toContain("Android only");
    // the order of the steps matters: group, then opt-in, then install
    const i = ["lapboard-testers", "apps/testing", "store/apps/details"].map((s) => html.indexOf(s));
    expect(i).toEqual([...i].sort((a, b) => a - b));
  });

  it("/privacy and /terms: final text, no draft banner or placeholders", async () => {
    for (const mod of [import("@/app/(public)/privacy/page"), import("@/app/(public)/terms/page")]) {
      const html = await render(mod);
      expect(html).not.toMatch(/to be filled in|Draft for the owner/i);
      expect(html.replace(/<[^>]*>/g, " "), "placeholder in the text").not.toMatch(/\[[^\]]*\]/);
      expect(html).toContain("Last updated: 2026-12-04");
      expect(html).toContain("lapboard@nullsect0r.dev");
      expect(html).toContain("Artistech Endeavors");
    }
    const privacy = await render(import("@/app/(public)/privacy/page"));
    for (const s of ["GPS traces are personal data", "Proton", "Esri", "GitHub", "Google Play", "4 days", "14 days", "Oregon"]) expect(privacy, s).toContain(s);
    const terms = await render(import("@/app/(public)/terms/page"));
    for (const s of ["18 or older", "Oregon", "as is", "distract"]) expect(terms, s).toContain(s);
  });

  it("/delete-account: steps, what goes, what stays, and the #data section", async () => {
    const html = await render(import("@/app/(public)/delete-account/page"));
    expect(html).toContain("Delete your Lapboard account");
    expect(html).toContain("Artistech Endeavors");
    expect(html).toContain("mailto:lapboard@nullsect0r.dev");
    expect(html).toContain('id="data"');
    expect(html).toContain('href="/shares"');
    expect(html).toContain("hash of your email");
  });

  it("the public frame: the CrossNav of Ari's sites, and the footer links App, Privacy, Terms and Delete account", async () => {
    const { default: Layout } = await import("@/app/(public)/layout");
    const { default: Page } = await import("@/app/(public)/terms/page");
    const html = renderToStaticMarkup(await Layout({ children: Page() }));
    for (const href of ["/app", "/test", "/privacy", "/terms", "/delete-account"]) expect(html, href).toContain(`href="${href}"`);
    // the CrossNav and the shared footer (PROJECTS_URL=off in tests: the baked-in list)
    expect(html).toContain('aria-label="Ari&#x27;s sites"');
    expect(html).toContain('href="https://www.aricummings.com"');
    expect(html).toMatch(/data-to="lapboard" aria-current="true"/);
    expect(html).toContain("AGPL-3.0");
  });
});

describe("proxy", () => {
  it("lets /app and /delete-account through without a session", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = (url: string) => proxy(new NextRequest(`http://lapboard.test${url}`));
    const passed = (r: Response) => r.headers.get("x-middleware-next") === "1";
    for (const p of ["/app", "/delete-account", "/privacy", "/terms"]) expect(passed(await go(p)), p).toBe(true);
    expect((await go("/account")).status).toBe(307);
    expect((await go("/app/x")).status).toBe(307);
  });
});

describe("install banner", () => {
  it("is hidden on /app, share links, live share views and admin; shown elsewhere", async () => {
    const { installBannerHidden } = await import("@/components/InstallBanner");
    for (const p of ["/app", "/s/abc", "/s/abc/sessions/x", "/live/Log-1", "/admin", "/admin/users/2"]) expect(installBannerHidden(p), p).toBe(true);
    for (const p of ["/", "/sessions", "/sessions/x", "/tracks/3", "/live", "/account", "/shares", "/application"]) expect(installBannerHidden(p), p).toBe(false);
  });

  it("renders nothing on the server (localStorage is checked after mount)", async () => {
    const { InstallBanner } = await import("@/components/InstallBanner");
    const { createElement } = await import("react");
    expect(renderToStaticMarkup(createElement(InstallBanner))).toBe("");
  });
});
