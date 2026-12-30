import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createAppServer, SECURITY_HEADERS, cspForProvider } from "../server.js";
import { PROVIDER_IDS } from "../src/providers.js";

let server;
let port;

before(async () => {
  server = createAppServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject); // e.g. EPERM when a sandbox forbids binding a local port
    server.listen(0, "127.0.0.1", resolve);
  });
  port = server.address().port;
});
after(() => new Promise((r) => server.close(() => r())));

function request(path, { host, method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method, headers: Object.fromEntries(Object.entries({ Host: host ?? `localhost:${port}`, ...headers }).filter(([, v]) => v !== undefined)) },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

test("binds to loopback only", () => {
  assert.equal(server.address().address, "127.0.0.1");
});

test("serves allow-listed files with every security header", async () => {
  for (const p of ["/", "/index.html", "/styles.css", "/tutor-prompt.md", "/scenarios.md", "/src/app.js", "/src/adapter-compat.js", "/vendor/anthropic-sdk.js", "/assets/washi.svg", "/assets/login-bg.webp", "/assets/garden.jpg", "/assets/HankenGrotesk.woff2", "/assets/ShipporiMincho-Regular.woff2"]) {
    const r = await request(p);
    assert.equal(r.status, 200, p);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers[k.toLowerCase()], v, `${p} ${k}`);
    assert.ok(r.headers["content-security-policy"], `${p} CSP`);
  }
  const js = await request("/src/app.js");
  assert.match(js.headers["content-type"], /text\/javascript/);
});

test("the CSP is narrowed to the provider chosen in ?provider=", async () => {
  for (const id of PROVIDER_IDS) {
    const r = await request(`/?provider=${id}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-security-policy"], cspForProvider(id), id);
  }
  // Unknown or hostile values fall back to the default provider's (equally strict) policy.
  for (const bad of ["bogus", "__proto__", "constructor", "openai%0d%0aX-Evil:1", "", "openai,xai", "https://evil.example"]) {
    const r = await request(`/?provider=${bad}`);
    assert.equal(r.status, 200, bad);
    assert.equal(r.headers["content-security-policy"], cspForProvider("anthropic"), bad);
    assert.equal(r.headers["x-evil"], undefined);
  }
});

test("errors also carry the security headers", async () => {
  const r = await request("/nope");
  assert.equal(r.status, 404);
  assert.equal(r.headers["x-frame-options"], "DENY");
  assert.ok(r.headers["content-security-policy"]);
});

test("rejects foreign Host headers (DNS rebinding)", async () => {
  for (const host of ["evil.example.com", `evil.example.com:${port}`, `localhost.evil.com:${port}`, "localhost", `127.0.0.1:${port + 1}`]) {
    assert.equal((await request("/", { host })).status, 403, host);
  }
  assert.equal((await request("/", { host: `127.0.0.1:${port}` })).status, 200);
});

test("does not serve anything outside the allow-list", async () => {
  for (const p of [
    "/assets/OFL.txt", "/assets/ShipporiMincho-Regular.ttf", "/assets/", "/assets/../server.js", "/server.js", "/package.json", "/tests/security.test.mjs", "/.claude/settings.json",
    "/src/", "/src", "/vendor/", "/%2e%2e/server.js", "/src/../server.js", "/src/%2e%2e/server.js",
    "/..%2fserver.js", "/src/app.js%00.png", "/src/app.js/", "/SRC/app.js",
  ]) {
    const r = await request(p);
    assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
  }
});

test("only GET and HEAD are allowed", async () => {
  assert.equal((await request("/", { method: "POST" })).status, 405);
  assert.equal((await request("/", { method: "PUT" })).status, 405);
  assert.equal((await request("/", { method: "HEAD" })).status, 200);
});

// ---- the shared-history endpoint was removed (4.2): history lives in each browser and moves by Export/Import backup ----

test("no /api/progress endpoint: GET is 404, writes are 405, and no data file is served", async () => {
  assert.equal((await request("/api/progress")).status, 404);
  for (const method of ["PUT", "POST", "DELETE"]) assert.equal((await request("/api/progress", { method })).status, 405, method);
  assert.equal((await request("/data/progress.json")).status, 404);
  assert.equal((await request("/src/sync.js")).status, 404, "sync.js is gone");
  assert.equal((await request("/src/merge.js")).status, 404, "merge.js is gone");
});

test("the reading dictionary is served gzip-compressed when the browser accepts it, and as plain JSON otherwise", async (t) => {
  if (!fs.existsSync(new URL("../assets/readings.json", import.meta.url))) return t.skip("assets/readings.json not built");
  const get = (headers) => new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: "/assets/readings.json", headers: { Host: `localhost:${port}`, ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on("error", reject);
  });
  const gz = await get({ "Accept-Encoding": "gzip" });
  assert.equal(gz.status, 200);
  assert.equal(gz.headers["content-encoding"], "gzip");
  assert.match(gz.headers["content-type"], /application\/json/);
  assert.match(gz.headers.vary, /Accept-Encoding/);
  assert.ok(gz.headers["content-security-policy"]);
  const { gunzipSync } = await import("node:zlib");
  const parsed = JSON.parse(gunzipSync(gz.body).toString("utf8"));
  assert.equal(parsed.v, 1);
  assert.ok(Object.keys(parsed.words).length > 100_000);
  const raw = await get({ "Accept-Encoding": "identity" });
  assert.equal(raw.headers["content-encoding"], undefined);
  assert.equal(JSON.parse(raw.body.toString("utf8")).v, 1);
  assert.ok(gz.body.length < raw.body.length / 2);
});

test("only readings.json is served from assets as JSON (no other .json)", async () => {
  for (const p of ["/assets/other.json", "/assets/readings.json.bak", "/assets/../data/progress.json"]) {
    assert.equal((await request(p)).status, 404, p);
  }
});
