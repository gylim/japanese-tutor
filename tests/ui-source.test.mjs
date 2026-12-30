// Source/style guards for the Washi & Sumi redesign (presentation layer).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
const md5 = (p) => createHash("md5").update(readFileSync(new URL(`../${p}`, import.meta.url))).digest("hex");

test("design tokens exist as CSS custom properties", () => {
  for (const t of ["--sumi", "--shu", "--ai", "--matcha", "--yamabuki", "--kinari", "--paper", "--muted", "--font-ui", "--font-ja-display", "--font-ja-body"])
    assert.match(css, new RegExp(`${t}\\s*:`), t);
});

test("no justified text anywhere", () => assert.doesNotMatch(css, /text-align\s*:\s*justify/));

test("sheet is rgba(251,247,238,.85) with no gradient veil", () => {
  assert.match(css, /rgba\(251,\s*247,\s*238,\s*\.85\)/);
  assert.doesNotMatch(css, /bg-veil/);
  assert.doesNotMatch(css, /\.bg-stage[^{]*\{[^}]*gradient/);
});

test("the sticky header has no filter, backdrop-filter or transform", () => {
  for (const m of css.matchAll(/(^|\n)\s*(header[^{,]*)\{([^}]*)\}/g))
    assert.doesNotMatch(m[3], /(?<![-\w])(filter|backdrop-filter|transform)\s*:/, m[2]);
});

test("switches are 48x28", () => {
  assert.match(css, /\.sw[^{]*\{[^}]*width:\s*48px/);
  assert.match(css, /\.sw[^{]*\{[^}]*height:\s*28px/);
});

test("removed UI strings stay removed", () => {
  assert.doesNotMatch(app, /No practice yet today/);
  assert.doesNotMatch(app, /🔊/);
  assert.doesNotMatch(app, /box \$\{/);
  assert.doesNotMatch(app, /due \$\{[^}]*\.due\}/);
});

test("artwork files are untouched", () => {
  assert.equal(md5("assets/garden.jpg"), "021b821eed9f168a964bf00b2efea9a8");
  assert.equal(md5("assets/login-bg.webp"), "cfeac438a7cfb8eb8aca4c66fea3a5d0");
  assert.equal(md5("assets/washi.svg"), "45f4254ab2ef51390df4a18c796610eb");
});
