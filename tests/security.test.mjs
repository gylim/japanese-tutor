import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { redact, looksLikeKey } from "../src/redact.js";
import { encryptKey, decryptKey } from "../src/crypto.js";
import { PROVIDERS, PROVIDER_IDS } from "../src/providers.js";
import { cspForProvider, META_CSP, buildCsp } from "../server.js";

const root = new URL("../", import.meta.url);
const srcDir = new URL("src/", root);
const srcFiles = readdirSync(srcDir).filter((f) => f.endsWith(".js"));
const read = (u) => readFileSync(u, "utf8");

// The pinned SHA-256 of vendor/anthropic-sdk.js (bundled from @anthropic-ai/sdk 1.17.0).
// If you re-vendor the SDK, review the diff and update this value deliberately.
const SDK_SHA256 = "e0757fa2451aa8ff4496e885b310c08bcab9c3bba76ea9237bf8849269616c8c";

test("src never uses HTML-string sinks or dynamic code execution", () => {
  const banned = /innerHTML|outerHTML|insertAdjacentHTML|document\s*\.\s*write|\beval\s*\(|new\s+Function|setTimeout\s*\(\s*["'`]/;
  for (const f of srcFiles) assert.doesNotMatch(read(new URL(f, srcDir)), banned, `${f} uses a banned API`);
});

test("src never persists the key or logs", () => {
  for (const f of srcFiles) {
    const text = read(new URL(f, srcDir));
    assert.doesNotMatch(text, /sessionStorage|document\.cookie|indexedDB/, `${f}`);
    assert.doesNotMatch(text, /console\./, `${f} logs to the console`);
    if (f !== "storage.js") assert.doesNotMatch(text, /localStorage/, `${f} touches localStorage directly`);
  }
});

test("only registered provider origins (and the SVG namespace) appear as URLs in app code", () => {
  const files = [...srcFiles.map((f) => new URL(f, srcDir)), new URL("index.html", root), new URL("styles.css", root)];
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const allowed = [
    ...PROVIDER_IDS.flatMap((id) => [new RegExp(`^${esc(PROVIDERS[id].origin)}`), new RegExp(`^${esc(PROVIDERS[id].baseURL)}`)]),
    /^http:\/\/www\.w3\.org\/2000\/svg$/,
  ];
  for (const u of files) {
    for (const m of read(u).matchAll(/https?:\/\/[^\s"'`)<>]+/g)) {
      assert.ok(allowed.some((re) => re.test(m[0])), `${u.pathname}: unexpected URL ${m[0]}`);
    }
  }
});

test("the key-handling code only talks to hosts in the registry", () => {
  // adapters build URLs from the provider registry or a pinned constant; no other absolute URLs.
  for (const f of ["adapter-compat.js", "api.js", "app.js"]) {
    assert.doesNotMatch(read(new URL(f, srcDir)), /https?:\/\//, `${f} contains a hard-coded URL`);
  }
  assert.match(read(new URL("adapter-anthropic.js", srcDir)), /baseURL: "https:\/\/api\.anthropic\.com"/);
});

test("index.html has no inline scripts/styles; its meta CSP is the union of all providers", () => {
  const html = read(new URL("index.html", root));
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i);
  const meta = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(meta, META_CSP);
});

test("each provider's header CSP allows network access to that provider only", () => {
  for (const id of PROVIDER_IDS) {
    const csp = cspForProvider(id);
    const connect = csp.split("; ").find((d) => d.startsWith("connect-src"));
    assert.equal(connect, `connect-src 'self' ${PROVIDERS[id].origin}`, id);
    for (const other of PROVIDER_IDS.filter((o) => o !== id)) {
      assert.ok(!csp.includes(PROVIDERS[other].origin), `${id} policy must not allow ${other}`);
    }
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /require-trusted-types-for 'script'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
  }
  // The meta policy intersects with the header, so the effective policy is the narrower one.
  assert.ok(buildCsp(PROVIDER_IDS.map((i) => PROVIDERS[i].origin)).includes("connect-src 'self'"));
});

test("vendored SDK matches the pinned hash and has no code-execution sinks", () => {
  const buf = readFileSync(new URL("vendor/anthropic-sdk.js", root));
  assert.equal(createHash("sha256").update(buf).digest("hex"), SDK_SHA256);
  assert.doesNotMatch(buf.toString("utf8"), /innerHTML|[^a-zA-Z.]eval\(|new Function/);
});

test("redact strips key-shaped text for every provider, and exact secrets", () => {
  const keys = [
    "sk-ant-api03-abcdefghijklmnop_QRSTUV-123",
    "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789",
    "xai-abcdefghijklmnopqrstuvwxyz0123456789",
    "pplx-abcdefghijklmnopqrstuvwxyz0123456789",
    "AIzaSyAbcdefghijklmnopqrstuvwxyz0123456",
  ];
  for (const key of keys) {
    assert.equal(redact(`error for ${key} here`), "error for [redacted-key] here", key);
    assert.equal(looksLikeKey(key), true, key);
  }
  // Mistral keys have no prefix: only exact-match redaction can catch them.
  const mistral = ["aBcDeFgHiJkLmNoP", "qRsTuVwXyZ012345"].join("");
  assert.equal(looksLikeKey(mistral), false);
  assert.equal(redact(`bad key ${mistral}!`, [mistral]), "bad key [redacted-key]!");
  assert.equal(looksLikeKey("hello world"), false);
});

test("encrypted key vault: round-trip, wrong passphrase, tamper, and no plaintext at rest", async () => {
  const key = "sk-ant-api03-abcdefghijklmnop_QRSTUV-123";
  const blob = await encryptKey(key, "correct horse battery", { iterations: 100_000 });
  assert.ok(!JSON.stringify(blob).includes("sk-ant"));
  assert.equal(await decryptKey(blob, "correct horse battery"), key);
  await assert.rejects(() => decryptKey(blob, "wrong passphrase!!"), /Wrong passphrase/);
  const tampered = { ...blob, ct: blob.ct.slice(0, -4) + "AAAA" };
  await assert.rejects(() => decryptKey(tampered, "correct horse battery"));
  await assert.rejects(() => decryptKey({ ...blob, iter: 1 }, "correct horse battery"), /damaged/);
  await assert.rejects(() => decryptKey({ ...blob, iter: 999_999_999 }, "correct horse battery"), /damaged/);
  const again = await encryptKey(key, "correct horse battery", { iterations: 100_000 });
  assert.notEqual(again.salt, blob.salt);
  assert.notEqual(again.ct, blob.ct);
});
