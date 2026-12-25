#!/usr/bin/env node
// Reads tokens.css, measures every pair the rules promise (WCAG 2.x), writes tokens.json.
// Exits 1 if any promised pair is under its floor. Usage: node scripts/tokens.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "tokens.css"), "utf8");
const block = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
const tokens = {};
for (const m of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) tokens[m[1]] = m[2].trim();
const hex = (name) => {
  const v = tokens[name];
  if (!/^#[0-9a-f]{6}$/i.test(v ?? "")) throw new Error(`--${name} is not a 6-digit hex: ${v}`);
  return v.toLowerCase();
};
const lum = (h) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
};

const sites = ["main", "slate-rain", "lapboard", "aetheris", "enclave", "multiforge", "inis", "blindspot", "obelisk", "ghost-kit", "edex", "share", "ironkey", "jobrythm"];
const failures = [];
const accents = sites.map((slug) => {
  const fill = hex(`accent-${slug}`);
  const bright = hex(`accent-${slug}-bright`);
  const row = {
    slug,
    accent: fill,
    accentBright: bright,
    inkOnFill: ratio(hex("ink"), fill),
    brightOnGround: ratio(bright, hex("ink")),
    brightOnRaised: ratio(bright, hex("ink-2")),
  };
  for (const k of ["inkOnFill", "brightOnGround", "brightOnRaised"]) if (row[k] < 4.5) failures.push(`${slug} ${k} ${row[k]}`);
  return row;
});
const text = Object.fromEntries(
  ["bone", "paper", "label", "muted", "danger", "ok", "line-strong"].map((n) => [n, { onGround: ratio(hex(n), hex("ink")), onRaised: ratio(hex(n), hex("ink-2")) }]),
);
for (const n of ["bone", "paper", "label", "danger", "ok"]) if (text[n].onRaised < 4.5) failures.push(`${n} on raised ${text[n].onRaised}`);
if (text["line-strong"].onRaised < 3) failures.push(`line-strong ${text["line-strong"].onRaised}`);

// Share's light palette (the only one): every text token on its ground and raised, the coral pair.
const lightStart = css.indexOf('[data-theme="light"] {');
const light = {};
if (lightStart >= 0) {
  for (const m of css.slice(lightStart, css.indexOf("}", lightStart)).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6});/g)) light[m[1]] = m[2].toLowerCase();
  const shareLight = css.match(/\[data-project="share"\]\[data-theme="light"\]\s*\{\s*--accent-bright:\s*(#[0-9a-fA-F]{6})/);
  if (!shareLight) failures.push("share's light --accent-bright is missing");
  else light["accent-share-bright"] = shareLight[1].toLowerCase();
}
const lightContrast = {};
if (lightStart >= 0) {
  for (const n of ["bone", "paper", "label", "muted", "danger", "ok", "line-strong", "accent-share-bright"]) {
    lightContrast[n] = { onGround: ratio(light[n], light.ink), onRaised: ratio(light[n], light["ink-2"]) };
  }
  for (const n of ["bone", "paper", "label", "muted", "danger", "ok", "accent-share-bright"]) if (lightContrast[n].onRaised < 4.5) failures.push(`light ${n} on raised ${lightContrast[n].onRaised}`);
  if (lightContrast["line-strong"].onRaised < 3) failures.push(`light line-strong ${lightContrast["line-strong"].onRaised}`);
  lightContrast.onAccentOnFill = { onFill: ratio(light["on-accent"], hex("accent-share")), onHover: ratio(light["on-accent"], light["accent-fill-hover"]) };
  if (lightContrast.onAccentOnFill.onFill < 4.5 || lightContrast.onAccentOnFill.onHover < 4.5) failures.push(`light on-accent ${JSON.stringify(lightContrast.onAccentOnFill)}`);
}

const json = {
  $comment: "Generated from tokens.css by scripts/tokens.mjs. Do not edit.",
  color: Object.fromEntries(Object.entries(tokens).filter(([, v]) => /^#[0-9a-f]{6}$/i.test(v)).map(([k, v]) => [k, v.toLowerCase()])),
  font: { mono: "IBM Plex Mono", sans: "IBM Plex Sans" },
  space: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => parseInt(tokens[`space-${i}`], 10)),
  radius: 0,
  accents,
  contrast: text,
  light: { color: light, contrast: lightContrast },
};
const out = JSON.stringify(json, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (readFileSync(join(root, "tokens.json"), "utf8") !== out) failures.push("tokens.json is stale: run node packages/brand/scripts/tokens.mjs");
} else writeFileSync(join(root, "tokens.json"), out);
console.table(accents);
console.table(text);
if (lightStart >= 0) console.table(lightContrast);
if (failures.length) {
  console.error("FAILED:\n" + failures.join("\n"));
  process.exit(1);
}
