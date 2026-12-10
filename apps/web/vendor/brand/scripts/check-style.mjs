#!/usr/bin/env node
// The style guard: no app defines a colour, a font or a radius. Everything comes from
// packages/brand. Usage: node packages/brand/scripts/check-style.mjs <dir> [<dir>...]
// Skips node_modules, .next, build output, generated brand copies (src/brand) and public/.
// A line that must break the rule (none should) can carry the comment `brand-allow: <why>`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SKIP = new Set(["node_modules", ".next", "out", "dist", "build", "brand", "public", "test-results", "playwright-report", "bin", "obj"]);
const EXT = /\.(css|scss|ts|tsx|js|jsx|mjs)$/;
const HEX = "#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\\b";

const rules = [
  // CSS: a hex colour or a colour function as a declaration's value.
  { css: true, name: "colour", re: new RegExp(`:[^;{}]*${HEX}`) },
  { css: true, name: "colour", re: /:[^;{}]*\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/ },
  { css: true, name: "font-family", re: /font-family\s*:\s*(?!\s*(?:var\(--(?:mono|sans)\)|inherit)\s*(?:!important)?\s*[;}])/ },
  { css: true, name: "font shorthand", re: /(?:^|[;{\s])font\s*:/ },
  { css: true, name: "border-radius", re: /border-radius\s*:\s*(?!\s*(?:0|var\(--radius\))\s*(?:!important)?\s*[;}])/ },
  { css: true, name: "custom @theme", re: /@theme\b/ },
  // Script: colour strings, inline font and radius styles, Tailwind classes that pick their own.
  { css: false, name: "colour", re: new RegExp(`(?<!&)["'\`\\[(\\s:]${HEX}(?![0-9a-zA-Z;])`) },
  { css: false, name: "colour", re: /["'`]\s*(?:rgba?|hsla?|oklch)\(/ },
  { css: false, name: "font-family", re: /fontFamily\s*:/ },
  { css: false, name: "border-radius", re: /borderRadius\s*:/ },
  { css: false, name: "tailwind radius", re: /\brounded-(?:xs|sm|md|lg|xl|2xl|3xl|4xl|full|\[|[trblse]{1,2}\b)/ },
  { css: false, name: "tailwind radius", re: /className=[^>]*["'`\s]rounded(?=["'`\s])/ },
  { css: false, name: "tailwind arbitrary colour/font", re: /\b(?:bg|text|border|fill|stroke|outline|decoration|ring|from|to|via|shadow|font)-\[(?:#|rgb|hsl|var\(--font|["'])/ },
  { css: false, name: "tailwind palette colour", re: /\b(?:bg|text|border|fill|stroke|outline|decoration|ring)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-[0-9]{2,3})?\b/ },
  { css: false, name: "shadow", re: /\bshadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner|\[)/ },
  { css: false, name: "shadow", re: /className=[^>]*["'`\s]shadow(?=["'`\s])/ },
];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (EXT.test(name)) yield path;
  }
}

const problems = [];
const roots = process.argv.slice(2);
if (roots.length === 0) {
  console.error("usage: check-style.mjs <dir>...");
  process.exit(2);
}
for (const root of roots) {
  for (const file of files(root)) {
    const css = /\.s?css$/.test(file);
    const text = readFileSync(file, "utf8");
    // Comments are not code: in CSS drop every /* … */ (keeping line numbers).
    const lines = (css ? text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")) : text).split("\n");
    lines.forEach((line, i) => {
      if (line.includes("brand-allow:")) return;
      const code = css ? line : line.replace(/^\s*\/\/.*$/, "").replace(/\s\/\/\s.*$/, "");
      for (const rule of rules) if (rule.css === css && rule.re.test(code)) problems.push(`${relative(process.cwd(), file)}:${i + 1}: ${rule.name}: ${line.trim().slice(0, 140)}`);
    });
  }
}
if (problems.length) {
  console.error(`Style guard: ${problems.length} problem(s). Colours, fonts and radii come from packages/brand only.\n` + problems.join("\n"));
  process.exit(1);
}
console.log(`Style guard: clean (${roots.join(", ")})`);
