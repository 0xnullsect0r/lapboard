import { chromium } from "@playwright/test";
const B = "http://127.0.0.1:3999";
const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" });
const errors = [];
for (const [name, vp] of [["desk", { width: 1440, height: 1000 }], ["phone", { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, colorScheme: "dark" });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(`${name} ${page.url()}: ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`${name} ${page.url()}: ${e.message}`));
  await page.goto(B + "/login");
  await page.fill("input[name=email]", "me@example.com");
  await page.fill("input[name=password]", "correct horse battery");
  await page.click("button[type=submit]");
  await page.waitForURL(B + "/");
  for (const [p, f] of [["/", "board"], ["/sessions/Log-20261202-191636", "session"], ["/settings", "settings"], ["/upload", "upload"], ["/tracks", "tracks"]]) {
    await page.goto(B + p, { waitUntil: "networkidle" });
    await page.waitForTimeout(1600);
    await page.screenshot({ path: `${process.env.S}/shot-${name}-${f}.png`, fullPage: true });
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no console errors");
