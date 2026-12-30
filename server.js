// Dependency-free static server for the Japanese tutor.
// Purpose: send real security headers (a <meta> CSP cannot express frame-ancestors), bind to
// loopback only, refuse DNS-rebinding requests, and narrow the Content-Security-Policy to the ONE
// provider selected with ?provider=<id>, so a key can only ever be sent to its own provider.
// It never sees the API key: the browser talks to the provider directly.
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { providerFromSearch } from "./src/providers.js";
import { ALLOW, CSP, SECURITY_HEADERS, cspForProvider } from "./src/headers.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

// The policy, headers and allow-list live in src/headers.js (shared with the Cloudflare Pages function).
export { buildCsp, cspForProvider, META_CSP, CSP, SECURITY_HEADERS } from "./src/headers.js";

export function createAppServer({ root = ROOT, allowedHosts = [] } = {}) {
  let gzCache = null; // gzip of the reading dictionary, made once
  const server = http.createServer(async (req, res) => {
    let csp = CSP;
    const send = (status, body, extra = {}) => {
      res.writeHead(status, { ...SECURITY_HEADERS, "Content-Security-Policy": csp, ...extra });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const plain = { "Content-Type": "text/plain; charset=utf-8" };
    try {
      // DNS-rebinding defence: only answer to our own loopback host names.
      const port = server.address()?.port;
      const host = req.headers.host;
      const hostOk = host && ([`localhost:${port}`, `127.0.0.1:${port}`].includes(host) || allowedHosts.includes(host.toLowerCase()));
      if (!hostOk) {
        return send(403, "Forbidden", plain);
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        return send(405, "Method Not Allowed", { ...plain, Allow: "GET, HEAD" });
      }
      let url;
      let pathname;
      try {
        url = new URL(req.url, "http://localhost");
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return send(400, "Bad Request", plain);
      }
      // The selected provider only matters for the page itself; unknown values fall back to the default.
      csp = cspForProvider(providerFromSearch(url.search));
      if (pathname === "/") pathname = "/index.html";
      if (!ALLOW.test(pathname)) return send(404, "Not Found", plain);
      const file = path.join(root, pathname);
      if (!file.startsWith(root + path.sep)) return send(404, "Not Found", plain);
      let data;
      try {
        data = await fs.readFile(file);
      } catch {
        return send(404, "Not Found", plain);
      }
      const headers = { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" };
      if (pathname === "/assets/readings.json") {
        // The reading dictionary is ~7 MB of JSON: send it compressed, and let the browser keep it for a day.
        headers["Cache-Control"] = "private, max-age=86400";
        headers.Vary = "Accept-Encoding";
        if (/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
          headers["Content-Encoding"] = "gzip";
          if (!gzCache || gzCache.src !== data.length) gzCache = { src: data.length, buf: zlib.gzipSync(data, { level: 6 }) };
          data = gzCache.buf;
        }
      }
      return send(200, data, headers);
    } catch {
      return send(500, "Server error", plain);
    }
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8080);
  // Loopback only unless you opt in: HOST=0.0.0.0 to listen publicly (a Node host behind HTTPS), and ALLOWED_HOSTS to
  // name the host names it may answer to (comma-separated, with the port if not 80/443), so DNS rebinding stays refused.
  const host = process.env.HOST || "127.0.0.1";
  const allowedHosts = String(process.env.ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  const server = createAppServer({ allowedHosts });
  server.listen(port, host, () => {
    console.log(`Japanese tutor running at http://localhost:${port}  (${host === "127.0.0.1" ? "loopback only; " : `listening on ${host}; `}Ctrl+C to stop)`);
  });
}
