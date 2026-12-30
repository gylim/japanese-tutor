// Cloudflare Pages Function: runs for the page itself (see _routes.json, written by scripts/build-static.mjs).
// It adds what a static host can't: the Content-Security-Policy narrowed to the ONE provider chosen with
// ?provider=<id> (so an API key can only ever be sent to its own provider), the shared security headers, and HSTS.
// It never sees the API key (the browser talks to the provider directly) and has no bindings or secrets.
import { ALLOW, SECURITY_HEADERS, HSTS, cacheControlFor, cspForProvider } from "../src/headers.js";
import { providerFromSearch } from "../src/providers.js";

const text = (status, body, extra = {}) =>
  new Response(body, { status, headers: { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8", ...extra } });

export async function onRequest({ request, next }) {
  if (request.method !== "GET" && request.method !== "HEAD") return text(405, "Method Not Allowed", { Allow: "GET, HEAD" });
  const url = new URL(request.url);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return text(400, "Bad Request");
  }
  // Defence in depth: the build only copies allow-listed files, but nothing else is ever answered either.
  if (!ALLOW.test(pathname === "/" ? "/index.html" : pathname)) return text(404, "Not Found");

  const res = await next();
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  out.headers.set("Cache-Control", cacheControlFor(pathname));
  out.headers.set("Content-Security-Policy", cspForProvider(providerFromSearch(url.search)));
  if (url.protocol === "https:") out.headers.set("Strict-Transport-Security", HSTS);
  return out;
}
