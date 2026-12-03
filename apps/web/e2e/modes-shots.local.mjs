// Local visual check of the recording-mode pages (scratch dev server on :3999). Not part of CI.
import { chromium } from "@playwright/test";
const B = process.env.B ?? "http://localhost:3999";
const OUT = process.env.S;
const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
const errors = [];
const pages = [
  ["/", "board"],
  ["/sessions", "sessions"],
  ["/sessions/Log-20261203-120000", "drag"],
  ["/sessions/Log-20261203-130000", "trail"],
  ["/sessions/Log-20261204-090000", "segment"],
  ["/sessions/Log-20261204-110000", "raw"],
];
for (const [name, vp, scheme] of [
  ["desk", { width: 1440, height: 1000 }, "dark"],
  ["phone", { width: 390, height: 844 }, "dark"],
  ["light", { width: 1440, height: 1000 }, "light"],
]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, colorScheme: scheme });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(`${name} ${page.url()}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${name} ${page.url()}: ${e.message}`));
  await page.goto(B + "/login");
  await page.fill("input[name=email]", process.env.EMAIL);
  await page.fill("input[name=password]", process.env.PASS);
  await page.click("button[type=submit]");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  if (page.url().includes("/first-run")) {
    await page.fill("input[name=newEmail]", "me@example.com");
    await page.fill("input[name=newPassword]", "correct horse battery");
    await page.fill("input[name=confirm]", "correct horse battery");
    await page.click("button[type=submit]");
    await page.waitForURL((u) => !u.pathname.startsWith("/first-run"));
    process.env.EMAIL = "me@example.com";
    process.env.PASS = "correct horse battery";
  }
  for (const [p, f] of name === "light" ? pages.filter(([, f]) => f === "drag" || f === "trail") : pages) {
    await page.goto(B + p, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/m-${name}-${f}.png`, fullPage: true });
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no console errors");
