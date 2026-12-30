// The Tokyo Tower favicon: a real .ico (several PNG sizes), linked from the page and served by both hosts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createAppServer } from "../server.js";

const root = new URL("..", import.meta.url).pathname;
const ico = fs.readFileSync(`${root}favicon.ico`);

test("favicon.ico is a valid icon with 16, 32, 48 and 64 px PNG images", () => {
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1, "type: icon");
  const n = ico.readUInt16LE(4);
  const sizes = [];
  for (let i = 0; i < n; i++) {
    const e = 6 + i * 16;
    const size = ico[e] || 256, len = ico.readUInt32LE(e + 8), off = ico.readUInt32LE(e + 12);
    assert.ok(off + len <= ico.length, `entry ${i} lies inside the file`);
    assert.equal(ico.subarray(off, off + 8).toString("hex"), "89504e470d0a1a0a", `entry ${i} is a PNG`);
    assert.equal(ico.readUInt32BE(off + 16), size, "PNG width matches the directory");
    assert.equal(ico.readUInt32BE(off + 20), size, "PNG height matches the directory");
    sizes.push(size);
  }
  assert.deepEqual(sizes, [16, 32, 48, 64]);
  assert.ok(ico.length < 50_000);
});

test("the page links /favicon.ico (no inline data icon, no CSP change needed)", () => {
  const html = fs.readFileSync(`${root}index.html`, "utf8");
  assert.match(html, /<link rel="icon" href="\/favicon\.ico"/);
  assert.doesNotMatch(html, /href="data:,"/);
});

test("server.js serves /favicon.ico as an icon with the security headers", async () => {
  const server = createAppServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = server.address().port;
    const res = await new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port, path: "/favicon.ico" }, (r) => { const c = []; r.on("data", (d) => c.push(d)); r.on("end", () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(c) })); }).on("error", reject));
    assert.equal(res.status, 200);
    assert.equal(res.headers["content-type"], "image/x-icon");
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.deepEqual(res.body, ico);
  } finally {
    server.close();
  }
});
