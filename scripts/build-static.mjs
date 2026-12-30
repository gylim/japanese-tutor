// `npm run build:static`: assemble the folder Cloudflare Pages publishes (dist/site).
//
// Copies exactly the files the app serves (the ALLOW list in src/headers.js) and nothing else: no tests, evals,
// .claude, .git, spike or dist. Adds `_headers` (security headers for every file; the Content-Security-Policy is left
// to functions/_middleware.js because it depends on ?provider=), `_routes.json` (only the page itself runs the
// Function, so the free request quota isn't spent on assets) and a small 404.html (without one, Pages would answer
// every unknown path with index.html).
// FAILS, writing nothing, if any file to publish contains an API-key-shaped string.
//
// Usage: node scripts/build-static.mjs [--out dist/site] [--dry-run]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOW, SECURITY_HEADERS, HSTS } from "../src/headers.js";
import { findKeys } from "./package.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Repo files (posix paths) that are public: those matching the allow-list. */
export function publicFiles(root = ROOT) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (rel === "" && !["src", "vendor", "assets"].includes(e.name)) continue; // never look inside tests/, evals/, .git, …
        walk(path.join(dir, e.name), r);
      } else if (e.isFile() && ALLOW.test(`/${r}`)) out.push(r);
    }
  };
  walk(root, "");
  return out.sort();
}

export function headersFile() {
  const { "Cache-Control": _omit, ...shared } = SECURITY_HEADERS; // cache rules are set per path below
  const lines = ["/*", ...Object.entries({ ...shared, "Strict-Transport-Security": HSTS }).map(([k, v]) => `  ${k}: ${v}`)];
  lines.push("/assets/readings.json", "  ! Cache-Control", "  Cache-Control: public, max-age=86400");
  return lines.join("\n") + "\n";
}

export const routesFile = () => JSON.stringify({ version: 1, include: ["/", "/index.html"], exclude: [] }, null, 2) + "\n";

const NOT_FOUND = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found</title></head><body><p>Not found. <a href="/">Japanese Tutor</a></p></body></html>\n`;

export function buildStatic({ root = ROOT, out = path.join(root, "dist", "site"), dryRun = false, log = console.log } = {}) {
  const files = publicFiles(root);
  const required = ["index.html", "favicon.ico", "styles.css", "src/app.js", "assets/readings.json", "assets/garden.jpg", "assets/login-bg.webp"];
  const missing = required.filter((f) => !files.includes(f));
  if (missing.length) throw new Error(`Missing files the app needs: ${missing.join(", ")}`);
  const findings = files.flatMap((f) => findKeys(f, fs.readFileSync(path.join(root, f))));
  if (findings.length) throw new Error(`Refusing to build: API-key-shaped text in ${[...new Set(findings.map((f) => f.file))].join(", ")}. Nothing was written.`);
  let bytes = 0;
  for (const f of files) bytes += fs.statSync(path.join(root, f)).size;
  log(`${files.length} files, ${(bytes / 1e6).toFixed(1)} MB${dryRun ? " (dry run: nothing written)" : ` -> ${path.relative(root, out) || out}`}`);
  for (const f of files) log(`  ${f}`);
  if (dryRun) return { files, bytes };
  fs.rmSync(out, { recursive: true, force: true });
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(out, f));
  }
  fs.writeFileSync(path.join(out, "_headers"), headersFile());
  fs.writeFileSync(path.join(out, "_routes.json"), routesFile());
  fs.writeFileSync(path.join(out, "404.html"), NOT_FOUND);
  return { files, bytes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  try {
    buildStatic({ dryRun: args.includes("--dry-run"), ...(outIdx >= 0 ? { out: path.resolve(args[outIdx + 1]) } : {}) });
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
