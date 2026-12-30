// `npm run package`: build a shareable zip of the project with no third-party dependencies.
//
// Left out: node_modules/, spike/, evals/.cache/, data/, every .DS_Store, every .env* file, .claude/ (local assistant settings), dist/ (the output),
// and every file in evals/results/ except those of the latest run (the newest timestamp prefix, e.g. 2026-12-24T14-55-36*).
// Packaging FAILS, writing nothing, if any included file contains an API-key-shaped string. The only exception is an
// obvious placeholder inside tests/ (TESTKEY, xxxxxxxx, "abcdef", "0123456789"), because the redaction tests need key-shaped fixtures.
//
// Usage: node scripts/package.mjs [--out dist/name.zip] [--dry-run]
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { KEY_PATTERN_SOURCES } from "../src/providers.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOP = "japanese-tutor"; // folder name inside the zip, so unzipping makes one tidy directory

const EXCLUDED_DIRS = new Set(["node_modules", "spike", ".claude", "dist", ".git"]);
const EXCLUDED_PATHS = new Set(["evals/.cache", "data"]);
const EXCLUDED_NAMES = new Set([".DS_Store"]);
const isEnvFile = (name) => name === ".env" || name.startsWith(".env."); // .env, .env.local, .env.production … (not .envrc-style lookalikes)
const RUN_ID = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})/;

/** Every file under `root` (posix-style relative paths), minus the fixed exclusions. Sorted. */
export function listFiles(root = ROOT) {
  const out = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (EXCLUDED_NAMES.has(e.name) || isEnvFile(e.name)) continue;
      if (e.isDirectory()) {
        if (EXCLUDED_DIRS.has(e.name) || EXCLUDED_PATHS.has(r)) continue;
        walk(path.join(dir, e.name), r);
      } else if (e.isFile()) out.push(r);
    }
  };
  walk(root, "");
  return out.sort();
}

/** Of the files in evals/results/, keep only those of the newest run. Returns { keep, drop, latest }. */
export function selectResults(files) {
  const results = files.filter((f) => f.startsWith("evals/results/"));
  const ids = results.map((f) => RUN_ID.exec(path.posix.basename(f))?.[1]).filter(Boolean).sort();
  const latest = ids.at(-1) ?? null;
  const keepSet = new Set(results.filter((f) => latest && path.posix.basename(f).startsWith(latest)));
  return { latest, keep: results.filter((f) => keepSet.has(f)), drop: results.filter((f) => !keepSet.has(f)) };
}

export function chooseFiles(root = ROOT) {
  const all = listFiles(root);
  const { latest, keep, drop } = selectResults(all);
  const dropSet = new Set(drop);
  return { files: all.filter((f) => !dropSet.has(f)), droppedResults: drop, latestRun: latest, keptResults: keep };
}

// ---- API-key check --------------------------------------------------------------------------------------

const FAKE = /TESTKEY|SHOULDNEVERBEHERE|LEAKEDKEYVALUE|x{8,}|abcdef|0123456789|-abc$/i;

/** Key-shaped strings in a file: [{ file, match }]. Placeholders in tests/ are allowed; everything else is a finding. */
export function findKeys(file, content) {
  const text = Buffer.isBuffer(content) ? content.toString("latin1") : String(content);
  const seen = new Set(); // one key can match two patterns (sk-ant-… also matches sk-…): report it once
  const found = [];
  for (const src of KEY_PATTERN_SOURCES) {
    for (const m of text.matchAll(new RegExp(src, "g"))) {
      if (file.startsWith("tests/") && FAKE.test(m[0])) continue;
      if (seen.has(m.index)) continue;
      seen.add(m.index);
      found.push({ file, match: m[0].slice(0, 8) + "…" }); // never print the whole thing
    }
  }
  return found;
}

export function scanForKeys(root, files) {
  return files.flatMap((f) => findKeys(f, fs.readFileSync(path.join(root, f))));
}

// ---- a minimal zip writer (deflate) -----------------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

/** entries: [{ name, data: Buffer, mtime: Date }] -> zip Buffer. */
export function makeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data, mtime = new Date() } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const { time, date } = dosTime(mtime);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flags: UTF-8 names
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4); // made by: Unix
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(useDeflate ? 8 : 0, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(((0o100644 << 16) >>> 0), 38); // external attrs: regular file, rw-r--r--
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

// ---- main ----------------------------------------------------------------------------------------------------

export function buildPackage({ root = ROOT, out, dryRun = false, log = console.log } = {}) {
  const { files, droppedResults, latestRun, keptResults } = chooseFiles(root);
  const findings = scanForKeys(root, files);
  if (findings.length) {
    const lines = findings.map((f) => `  ${f.file}: ${f.match}`);
    throw new Error(`Packaging refused: ${findings.length} API-key-shaped string(s) in files that would be included:\n${lines.join("\n")}\nRemove them (or, for a test fixture in tests/, use an obvious placeholder such as TESTKEY) and run again.`);
  }
  const entries = files.map((f) => ({ name: `${TOP}/${f}`, data: fs.readFileSync(path.join(root, f)), mtime: fs.statSync(path.join(root, f)).mtime }));
  const total = entries.reduce((n, e) => n + e.data.length, 0);
  log(`Including ${files.length} files (${(total / 1e6).toFixed(1)} MB uncompressed):`);
  for (const f of files) log(`  ${f}`);
  log(`evals/results: kept ${keptResults.length} file(s) from the latest run ${latestRun ?? "(none)"}; left out ${droppedResults.length} older/unattributed file(s).`);
  log("Key check: no API-key-shaped strings in the included files.");
  if (dryRun) return { files, out: null };
  const target = path.resolve(root, out ?? `dist/${TOP}-${new Date().toISOString().slice(0, 10)}.zip`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const zip = makeZip(entries);
  fs.writeFileSync(target, zip);
  log(`Wrote ${path.relative(root, target)} (${(zip.length / 1e6).toFixed(1)} MB).`);
  return { files, out: target };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  try {
    buildPackage({ out: outIdx >= 0 ? args[outIdx + 1] : undefined, dryRun: args.includes("--dry-run") });
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
