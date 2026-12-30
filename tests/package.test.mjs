// `npm run package`: what goes in the zip, the API-key gate, and that the zip we write is a valid zip.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { listFiles, selectResults, chooseFiles, findKeys, buildPackage, makeZip, crc32 } from "../scripts/package.mjs";

function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jt-pkg-"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
// Fixtures are assembled at run time so this file itself holds no key-shaped literal (the gate would rightly refuse it).
const ANT = ["sk-ant-", "api03-Zk3Qm9Lr2VtXw8Yb5Nc7Hd1Jf4Gp6Ae0Us"].join("");
const PROJ = ["sk-proj-", "Zk3Qm9Lr2VtXw8Yb5Nc7Hd1Jf4Gp6Ae0Us"].join("");
const GOOGLE = ["AIza", "Sy", "D3adB33fC0ffee1234567890abcdefXYZ"].join("");
const PLACEHOLDER = ["sk-ant-", "api03-TESTKEY_", "abcdefghijklmnopqrstuvwxyz"].join("");
const BASE = { "server.js": "x", "src/app.js": "x", "tests/a.test.mjs": "x" };

test("excluded paths never appear: node_modules, spike, evals/.cache, .DS_Store (any depth), .claude, dist", () => {
  const dir = tree({
    ...BASE, ".DS_Store": "x", "src/.DS_Store": "x", "node_modules/pkg/index.js": "x", "spike/run.js": "x", "evals/.cache/abc.json": "x",
    ".claude/settings.local.json": "x", "dist/old.zip": "x", "evals/run.mjs": "x",
  });
  assert.deepEqual(listFiles(dir), ["evals/run.mjs", "server.js", "src/app.js", "tests/a.test.mjs"]);
});

test("data/ and .env* files are excluded; look-alikes and nested data folders are not", () => {
  const dir = tree({
    ...BASE, "data/progress.json": "{}", "data/sub/x.json": "{}", ".env": "K=1", ".env.local": "K=1", ".env.production": "K=1", "src/.env": "K=1", "evals/.env.test": "K=1",
    "src/data/words.js": "x", "environment.md": "x", ".envrc": "x", ".gitignore": "x",
  });
  assert.deepEqual(listFiles(dir), [".envrc", ".gitignore", "environment.md", "server.js", "src/app.js", "src/data/words.js", "tests/a.test.mjs"]);
});

test("evals/results keeps only the files of the latest run", () => {
  const files = [
    "evals/results/2026-12-22T12-29-25.json", "evals/results/2026-12-22T12-29-25-human.csv",
    "evals/results/2026-12-24T14-55-36.json", "evals/results/2026-12-24T14-55-36.md", "evals/results/2026-12-24T14-55-36-human.csv",
    "evals/results/2026-12-24T14-55-36-human-rubric.md", "evals/results/notes.txt", "evals/run.mjs",
  ];
  const r = selectResults(files);
  assert.equal(r.latest, "2026-12-24T14-55-36");
  assert.equal(r.keep.length, 4);
  assert.deepEqual(r.drop.sort(), ["evals/results/2026-12-22T12-29-25-human.csv", "evals/results/2026-12-22T12-29-25.json", "evals/results/notes.txt"]);
  assert.deepEqual(selectResults(["evals/run.mjs"]), { latest: null, keep: [], drop: [] }, "no results at all is fine");
  const dir = tree({ ...BASE, "evals/results/2026-01-01T00-00-00.json": "{}", "evals/results/2026-02-01T00-00-00.json": "{}" });
  assert.deepEqual(chooseFiles(dir).keptResults, ["evals/results/2026-02-01T00-00-00.json"]);
});

test("the key check fails on a real-looking key anywhere, and only allows obvious placeholders in tests/", () => {
  const real = ANT;
  assert.equal(findKeys("src/app.js", `const k = "${real}";`).length, 1);
  assert.equal(findKeys("evals/results/run.json", `{"x":"${real}"}`).length, 1);
  assert.equal(findKeys("README.md", GOOGLE).length, 1);
  assert.equal(findKeys("tests/x.test.mjs", `"${real}"`).length, 1, "a real-looking key in tests/ is still refused");
  assert.equal(findKeys("tests/x.test.mjs", `"${PLACEHOLDER}"`).length, 0);
  assert.equal(findKeys("src/app.js", `"${PLACEHOLDER}"`).length, 1, "placeholders are only tolerated in tests/");
  assert.ok(!JSON.stringify(findKeys("src/a.js", real)).includes(real), "the finding never echoes the whole key");
  assert.equal(findKeys("assets/pic.webp", Buffer.from(`\0\0${real}\0`, "latin1")).length, 1, "binary files are scanned too");
});

test("packaging refuses, and writes no zip, when an included file holds a key", () => {
  const dir = tree({ ...BASE, "src/leak.js": `export const K = "${PROJ}";` });
  const out = path.join(dir, "dist", "out.zip");
  assert.throws(() => buildPackage({ root: dir, out, log: () => {} }), /Packaging refused: 1 API-key-shaped.*src\/leak\.js/s);
  assert.equal(fs.existsSync(out), false);
  // the same tree without the leak packages fine
  fs.rmSync(path.join(dir, "src/leak.js"));
  buildPackage({ root: dir, out, log: () => {} });
  assert.equal(fs.existsSync(out), true);
});

// a tiny zip reader, independent of makeZip, to check the archive is well formed
function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(lh, lh + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(data.length, usize);
    assert.equal(crc32(data), crc);
    out[name] = data;
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

test("makeZip round-trips text, Japanese names, binary and empty files", () => {
  const bin = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7) % 256));
  const zip = readZip(makeZip([
    { name: "japanese-tutor/a.txt", data: Buffer.from("hello ".repeat(500)) },
    { name: "japanese-tutor/日本語.md", data: Buffer.from("会議") },
    { name: "japanese-tutor/bin.dat", data: bin },
    { name: "japanese-tutor/empty", data: Buffer.alloc(0) },
  ]));
  assert.deepEqual(Object.keys(zip), ["japanese-tutor/a.txt", "japanese-tutor/日本語.md", "japanese-tutor/bin.dat", "japanese-tutor/empty"]);
  assert.equal(zip["japanese-tutor/日本語.md"].toString(), "会議");
  assert.ok(zip["japanese-tutor/bin.dat"].equals(bin));
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926, "standard CRC-32 check value");
});

test("the real project packages cleanly and the zip holds exactly the listed files", () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jt-zip-")), "p.zip");
  const lines = [];
  const { files } = buildPackage({ out, log: (l) => lines.push(l) });
  const zip = readZip(fs.readFileSync(out));
  assert.deepEqual(Object.keys(zip).sort(), files.map((f) => `japanese-tutor/${f}`).sort());
  for (const bad of ["node_modules", "spike/", "evals/.cache", ".DS_Store", ".claude", "dist/", "/data/", "/.env"]) assert.ok(!Object.keys(zip).some((n) => n.includes(bad)), bad);
  for (const must of ["server.js", "src/app.js", "assets/readings.json", "tutor-prompt.md", "scenarios.md", "index.html", "vendor/anthropic-sdk.js"]) assert.ok(zip[`japanese-tutor/${must}`], must);
  assert.ok(lines.some((l) => l.includes("  server.js")), "the included file list is printed");
});
