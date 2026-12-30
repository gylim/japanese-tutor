// Deployment prep: shared headers module, the Cloudflare Pages function, and the static build.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ALLOW, SECURITY_HEADERS, HSTS, cacheControlFor, cspForProvider, buildCsp, META_CSP } from "../src/headers.js";
import * as serverExports from "../server.js";
import { PROVIDER_IDS, PROVIDERS, ALL_ORIGINS } from "../src/providers.js";
import { onRequest } from "../functions/_middleware.js";
import { buildStatic, publicFiles, headersFile, routesFile } from "../scripts/build-static.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const call = (url, { method = "GET", status = 200, body = "<html></html>" } = {}) =>
  onRequest({ request: new Request(url, { method }), next: async () => new Response(body, { status, headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=0, must-revalidate" } }) });

test("server.js re-exports the shared policy, unchanged", () => {
  for (const k of ["buildCsp", "cspForProvider", "META_CSP", "CSP", "SECURITY_HEADERS"]) assert.ok(k in serverExports, k);
  assert.equal(serverExports.cspForProvider, cspForProvider);
  assert.equal(serverExports.SECURITY_HEADERS, SECURITY_HEADERS);
  for (const id of PROVIDER_IDS) {
    const csp = cspForProvider(id);
    assert.match(csp, new RegExp(`connect-src 'self' ${PROVIDERS[id].origin.replace(/[.]/g, "\\.")}(;|$)`), id);
    assert.ok(!ALL_ORIGINS.filter((o) => o !== PROVIDERS[id].origin).some((o) => csp.includes(o)), `${id} names no other provider`);
    assert.match(csp, /frame-ancestors 'none'/);
  }
  assert.doesNotMatch(META_CSP, /frame-ancestors/);
  assert.match(buildCsp([]), /require-trusted-types-for 'script'/);
});

test("the allow-list publishes the licence notices and still refuses everything else", () => {
  for (const ok of ["/index.html", "/styles.css", "/src/app.js", "/favicon.ico", "/assets/readings.json", "/assets/garden.jpg", "/assets/login-bg.webp", "/assets/JMDICT-LICENSE.txt", "/assets/OFL-HankenGrotesk.txt", "/assets/OFL-ShipporiMincho.txt"]) assert.ok(ALLOW.test(ok), ok);
  for (const no of ["/assets/OFL.txt", "/assets/other.txt", "/assets/favicon.ico", "/favicon.png", "/server.js", "/package.json", "/tests/server.test.mjs", "/evals/run.mjs", "/.git/config", "/.claude/settings.json", "/functions/_middleware.js", "/wrangler.toml", "/src/", "/src/a/b.js", "/dist/site/index.html", "/_headers"]) assert.equal(ALLOW.test(no), false, no);
});

test("function: the CSP follows ?provider=, unknown values get the default, security headers are on", async () => {
  for (const id of PROVIDER_IDS) {
    const res = await call(`https://tutor.pages.dev/?provider=${id}`);
    assert.equal(res.headers.get("content-security-policy"), cspForProvider(id), id);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (k !== "Cache-Control") assert.equal(res.headers.get(k), v, `${id} ${k}`);
    assert.equal(res.headers.get("strict-transport-security"), HSTS);
  }
  for (const bad of ["/?provider=evil", "/?provider=", "/?provider=anthropic%00", "/?provider[]=openai", "/"]) {
    assert.equal((await call(`https://tutor.pages.dev${bad}`)).headers.get("content-security-policy"), cspForProvider("anthropic"), bad);
  }
  assert.equal((await call("http://localhost:8788/")).headers.get("strict-transport-security"), null, "no HSTS over plain http (local dev)");
});

test("function: the body and status pass through, and caching follows the path", async () => {
  const page = await call("https://t.pages.dev/", { body: "hello" });
  assert.equal(await page.text(), "hello");
  assert.equal(page.headers.get("cache-control"), "no-cache");
  assert.equal(cacheControlFor("/assets/readings.json"), "public, max-age=86400");
  assert.equal(cacheControlFor("/src/app.js"), "no-cache");
  assert.equal((await call("https://t.pages.dev/assets/readings.json")).headers.get("cache-control"), "public, max-age=86400");
  assert.equal((await call("https://t.pages.dev/", { status: 308 })).status, 308);
});

test("function: only GET/HEAD, and nothing off the allow-list is ever answered or even requested", async () => {
  for (const m of ["POST", "PUT", "DELETE", "PATCH"]) {
    const r = await call("https://t.pages.dev/", { method: m });
    assert.equal(r.status, 405, m);
    assert.equal(r.headers.get("allow"), "GET, HEAD");
  }
  assert.equal((await call("https://t.pages.dev/", { method: "HEAD" })).status, 200);
  let reached = 0;
  for (const p of ["/tests/server.test.mjs", "/.git/config", "/evals/run.mjs", "/server.js", "/functions/_middleware.js", "/%2e%2e/server.js", "/src/%2e%2e/server.js", "/%E0%A4%A", "/package.json"]) {
    const r = await onRequest({ request: new Request(`https://t.pages.dev${p}`), next: async () => { reached++; return new Response("secret"); } });
    assert.ok(r.status === 404 || r.status === 400, `${p} -> ${r.status}`);
    assert.ok(!(await r.text()).includes("secret"));
    assert.equal(r.headers.get("x-frame-options"), "DENY", `${p} errors carry the security headers too`);
  }
  assert.equal(reached, 0, "next() (the static assets) is never consulted for a path that isn't allowed");
});

test("static build: exactly the allow-listed files, plus _headers, _routes.json and 404.html", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "site-"));
  const lines = [];
  const { files } = buildStatic({ root: ROOT, out, log: (l) => lines.push(l) });
  const written = [];
  const walk = (d, rel = "") => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; e.isDirectory() ? walk(path.join(d, e.name), r) : written.push(r); } };
  walk(out);
  assert.deepEqual(written.filter((f) => !["_headers", "_routes.json", "404.html"].includes(f)).sort(), files);
  for (const must of ["index.html", "favicon.ico", "assets/garden.jpg", "assets/login-bg.webp", "assets/readings.json", "assets/JMDICT-LICENSE.txt", "assets/OFL-ShipporiMincho.txt", "assets/OFL-HankenGrotesk.txt", "src/app.js", "vendor/anthropic-sdk.js", "tutor-prompt.md", "scenarios.md"]) assert.ok(written.includes(must), must);
  for (const w of written) {
    assert.ok(["_headers", "_routes.json", "404.html"].includes(w) || ALLOW.test(`/${w}`), `${w} is public`);
    assert.doesNotMatch(w, /^(tests|evals|spike|dist|\.git|\.claude|functions|scripts)\//, w);
  }
  assert.ok(lines[0].includes("files"));
  for (const f of ["garden.jpg", "login-bg.webp"]) assert.deepEqual(fs.readFileSync(path.join(out, "assets", f)), fs.readFileSync(path.join(ROOT, "assets", f)), `${f} is copied byte for byte`);
  assert.equal(publicFiles(ROOT).includes("server.js"), false);
});

test("_headers and _routes.json agree with the shared policy and leave the CSP to the function", () => {
  const h = headersFile();
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (k !== "Cache-Control") assert.ok(h.includes(`  ${k}: ${v}\n`), k);
  assert.ok(h.includes(`Strict-Transport-Security: ${HSTS}`));
  assert.doesNotMatch(h, /Content-Security-Policy/i, "a second, fixed CSP would be intersected with the narrowed one and block the chosen provider");
  assert.match(h, /\/assets\/readings\.json\n {2}! Cache-Control\n {2}Cache-Control: public, max-age=86400/);
  const r = JSON.parse(routesFile());
  assert.equal(r.version, 1);
  assert.deepEqual(r.include, ["/", "/index.html"]);
  assert.ok(Array.isArray(r.exclude));
});

test("static build refuses, writing nothing, when a key-shaped string is in a file to publish", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repo-"));
  for (const f of publicFiles(ROOT)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(root, f)); }
  fs.appendFileSync(path.join(root, "styles.css"), `\n/* ${"sk-ant-" + "api03-" + "Zq".repeat(24)} */\n`);
  const out = path.join(root, "dist", "site");
  assert.throws(() => buildStatic({ root, out, log: () => {} }), /Refusing to build: API-key-shaped text in styles\.css\. Nothing was written\./);
  assert.equal(fs.existsSync(out), false);
  fs.rmSync(path.join(root, "src", "app.js"));
  assert.throws(() => buildStatic({ root, out, log: () => {} }), /Missing files|Refusing/);
});

test("wrangler.toml points Pages at the build output, and the Function ships with the repo", () => {
  const toml = fs.readFileSync(path.join(ROOT, "wrangler.toml"), "utf8");
  assert.match(toml, /pages_build_output_dir = "dist\/site"/);
  assert.ok(fs.existsSync(path.join(ROOT, "functions", "_middleware.js")));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.scripts["build:static"], "node scripts/build-static.mjs");
  assert.deepEqual(pkg.dependencies ?? {}, {}, "still no dependencies");
});

test("server.js stays loopback-only by default and takes HOST / ALLOWED_HOSTS only from the environment", () => {
  const src = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  assert.match(src, /process\.env\.HOST \|\| "127\.0\.0\.1"/);
  assert.match(src, /ALLOWED_HOSTS/);
});

test("server.js: a named host is answered only when ALLOWED_HOSTS lists it; others stay refused", async () => {
  const http = await import("node:http");
  const get = (port, host) => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port, path: "/", headers: { Host: host } }, (r) => { r.resume(); resolve(r.statusCode); }).on("error", reject));
  for (const [allowed, host, want] of [[[], "tutor.example.com", 403], [["tutor.example.com"], "tutor.example.com", 200], [["tutor.example.com"], "TUTOR.example.com", 200], [["tutor.example.com"], "evil.example.com", 403]]) {
    const server = serverExports.createAppServer({ allowedHosts: allowed });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    try { assert.equal(await get(server.address().port, host), want, `${allowed} / ${host}`); } finally { server.close(); }
  }
});
