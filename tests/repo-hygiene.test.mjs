// Sharing the repository on GitHub and deploying it from there (Cloudflare Pages Git integration).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { findKeys } from "../scripts/package.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const pkg = JSON.parse(read("package.json"));

test("LICENSE is MIT and package.json says so", () => {
  assert.match(read("LICENSE"), /^MIT License\n\nCopyright \(c\) 2026 \S+/);
  assert.match(read("LICENSE"), /Permission is hereby granted, free of charge/);
  assert.equal(pkg.license, "MIT");
});

test("NOTICE.md covers every third-party part and the AI-generated artwork", () => {
  const n = read("NOTICE.md");
  for (const must of ["JMdict", "CC BY-SA 4.0", "Hanken Grotesk", "Shippori Mincho", "SIL Open Font License", "Noto Emoji", "Apache License 2.0", "@anthropic-ai/sdk", "AI-generated", "garden.jpg", "login-bg.webp", "same MIT licence"]) assert.ok(n.includes(must), must);
  for (const f of ["JMDICT-LICENSE.txt", "OFL-HankenGrotesk.txt", "OFL-ShipporiMincho.txt"]) assert.ok(fs.existsSync(path.join(ROOT, "assets", f)), f);
  assert.match(read("README.md"), /AI-generated/);
});

test("SECURITY.md explains key handling and private reporting", () => {
  const s = read("SECURITY.md");
  assert.match(s, /memory only/);
  assert.match(s, /Report a vulnerability/);
});

test("Cloudflare Git settings documented in wrangler.toml match package.json and .node-version", () => {
  const toml = read("wrangler.toml");
  const name = /^name = "([a-z0-9-]+)"/m.exec(toml)[1];
  const out = /^pages_build_output_dir = "([^"]+)"/m.exec(toml)[1];
  assert.equal(pkg.scripts["build:static"], "node scripts/build-static.mjs");
  assert.ok(toml.includes(`Project name \`${name}\``), "project name");
  assert.ok(toml.includes("build command `npm run build:static`"), "build command");
  assert.ok(toml.includes(`build output directory \`${out}\``), "output directory");
  assert.ok(toml.includes("production branch `main`"));
  assert.match(read(".node-version").trim(), /^22$/);
  assert.ok(fs.existsSync(path.join(ROOT, "functions", "_middleware.js")), "Pages finds functions/ at the repo root");
  assert.match(read(".gitignore"), /^dist\/$/m, "the build output is produced on Cloudflare, not committed");
});

test("the README is for end users: no deployment or packaging instructions, and it points to the other documents", () => {
  const r = read("README.md");
  for (const gone of ["wrangler", "Cloudflare", "build:static", "npm run package", "Deploy from", "Sharing a copy", "Deploying"]) assert.ok(!r.includes(gone), gone);
  for (const must of ["## What it does", "## Known limitations", "TECHNICAL.md", "SECURITY.md", "NOTICE.md", "AI-generated"]) assert.ok(r.includes(must), must);
  assert.ok(read("TECHNICAL.md").includes("README.md"));
  assert.ok(!read("TECHNICAL.md").includes("wrangler"), "technical notes are about the app, not the maintainer's hosting");
});

test("SECURITY.md holds the key-protection table", () => {
  const s = read("SECURITY.md");
  for (const must of ["## Your API key: what protects it", "Per-provider network lock", "Memory only", "What it cannot protect against"]) assert.ok(s.includes(must), must);
  assert.ok(!read("README.md").includes("| Layer |"), "the table moved out of the README");
});

test("CI runs the tests and the static build with read-only permissions and no secrets", () => {
  const y = read(".github/workflows/ci.yml");
  assert.match(y, /^permissions:\n {2}contents: read$/m);
  assert.match(y, /run: node --test tests\//);
  assert.match(y, /run: npm run build:static/);
  assert.match(y, /actions\/checkout@v\d+/);
  assert.match(y, /actions\/setup-node@v\d+/);
  assert.doesNotMatch(y, /secrets\./);
  assert.doesNotMatch(y, /pull_request_target/);
});

test(".gitignore keeps build output, local secrets, spikes and run results out of the repo", () => {
  const g = read(".gitignore");
  for (const rule of ["node_modules/", "dist/", ".wrangler/", ".dev.vars", ".env", ".env.*", "spike/", "evals/results/", ".claude/"]) assert.ok(g.split("\n").includes(rule), rule);
  assert.match(read(".gitattributes"), /readings\.json linguist-generated/);
});

function tracked() {
  try {
    return execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  } catch {
    return null; // not a git checkout (e.g. the packaged zip): nothing to check
  }
}

test("nothing that would be committed contains a personal email, a home path or an API key", (t) => {
  const files = tracked();
  if (!files) return t.skip("not a git checkout");
  const email = ["gylim.benjamin", "gmail.com"].join("@");
  const home = ["", "Users", "benjaminlim"].join("/");
  const bad = [];
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    const buf = fs.readFileSync(path.join(ROOT, f));
    const text = buf.toString("latin1");
    if (text.includes(email) || text.includes(home)) bad.push(`${f}: personal data`);
    for (const k of findKeys(f, buf)) bad.push(`${f}: key-shaped ${k.match}`);
  }
  assert.deepEqual(bad, []);
  for (const f of files) assert.doesNotMatch(f, /^(spike|dist|\.claude|\.wrangler|node_modules)\//, f);
  for (const must of ["assets/readings.json", "assets/garden.jpg", "assets/login-bg.webp", "functions/_middleware.js", "wrangler.toml", "LICENSE", ".node-version"]) assert.ok(files.includes(must), `${must} is part of the repo`);
});
