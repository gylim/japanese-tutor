// Security headers and the public-path allow-list, shared by server.js (local / Node hosts) and
// functions/_middleware.js (Cloudflare Pages). Pure: no Node imports, so it also runs in a Worker.
import { PROVIDERS, ALL_ORIGINS, providerFromSearch } from "./providers.js";

// Only these paths are ever served. No directory listing, no dotfiles, no tests, no .claude.
// The three .txt files are the licence notices for the fonts and the dictionary, published alongside them.
export const ALLOW =
  /^\/(index\.html|favicon\.ico|styles\.css|tutor-prompt\.md|scenarios\.md|src\/[a-z0-9-]+\.js|vendor\/anthropic-sdk\.js|assets\/(?:[A-Za-z0-9-]+\.(?:svg|woff2|webp|jpg)|readings\.json|JMDICT-LICENSE\.txt|OFL-HankenGrotesk\.txt|OFL-ShipporiMincho\.txt))$/;

/** CSP allowing network access to 'self' (for tutor-prompt.md / scenarios.md) plus the given origins. */
export function buildCsp(origins, { frameAncestors = true } = {}) {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${origins.join(" ")}`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    ...(frameAncestors ? ["frame-ancestors 'none'"] : []),
    "require-trusted-types-for 'script'",
  ].join("; ");
}

/** The strict, per-provider policy sent as an HTTP header. */
export const cspForProvider = (id) => buildCsp([PROVIDERS[id].origin]);
/** Union of all providers, used in the <meta> fallback in index.html (the header narrows it further). */
export const META_CSP = buildCsp(ALL_ORIGINS, { frameAncestors: false });
/** Policy for the default provider (kept for convenience and tests). */
export const CSP = cspForProvider(providerFromSearch(""));

// Headers that are the same for every response.
export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(self), geolocation=(), payment=(), usb=()",
  "Cache-Control": "no-store",
};

/** Added on a public HTTPS host (never on the loopback server: HSTS on localhost would stick in the browser). */
export const HSTS = "max-age=31536000";

/** Cache rule per path on a public host: the 7 MB dictionary may be kept for a day, everything else revalidates. */
export const cacheControlFor = (pathname) => (pathname === "/assets/readings.json" ? "public, max-age=86400" : "no-cache");
