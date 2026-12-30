# Security

## Your API key: what protects it

You paste your own key from an AI provider. The app is built so that the key is held **in your browser's memory only**, is sent **only to the provider you chose**, and is never written anywhere you could not erase by closing the tab. No server of ours ever sees it: your browser talks to the provider directly.

| Layer | What it does |
|---|---|
| **Per-provider network lock** | The page is served with a Content-Security-Policy that allows network access to **only the provider you chose** (`/?provider=openai` allows `api.openai.com` and nothing else), plus `script-src 'self'`, no inline script or style, and Trusted Types required. Even injected script could not send your key to another site, including another AI provider. Switching provider reloads the page. |
| **No third-party code** | Anthropic uses the official SDK, bundled in `vendor/anthropic-sdk.js` (its SHA-256 is pinned in `tests/security.test.mjs`) and loaded only for that provider. The other providers use a small `fetch` adapter (`src/adapter-compat.js`) that sends only `Authorization` and `Content-Type`, with no cookies and no referrer. No CDN, analytics or external images; fonts are self-hosted. |
| **No HTML injection** | All text is inserted as text nodes. A test fails if `src/` uses `innerHTML`-style sinks or `eval`. |
| **Memory only** | The key lives only inside the provider adapter's closure. Never in `localStorage`, `sessionStorage`, cookies, URLs, logs or backups. Gone on reload or close. |
| **Optional "Remember on this device"** | Encrypted with AES-GCM using a PBKDF2 (600,000 iterations) key from a passphrase you choose (at least 10 characters), stored separately per provider. Protects against someone copying your browser profile or disk, not against a malicious script running in your page. **Log out and forget saved key** deletes it. |
| **Auto-lock and log out** | The key is wiped after 30 idle minutes (configurable in Settings) and on Log out. |
| **Security headers** | The server that delivers the page (the local `server.js`, or the hosted copy's page function) sends `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, COOP/CORP and a restrictive `Permissions-Policy` (microphone for this site only). It answers GET/HEAD only and serves only an allow-list of files. The local server also binds to `127.0.0.1` only and rejects unexpected `Host` headers (DNS rebinding). |
| **Blast-radius limits** | Admin keys (Anthropic `sk-ant-admin…`, OpenAI `sk-admin-…`) are refused, and a key pasted under the wrong provider is refused locally. Use a **dedicated key** with a **spend limit** where the provider offers one, and revoke it when you are done. |
| **Key-safe errors** | Error messages are fixed text. Anything key-shaped (every provider's prefix) and the exact key you typed (needed for prefix-less Mistral keys) are redacted before any message is shown. Exports and "Copy details" reports never contain a key. |
| **Untrusted input** | Imported backups, `scenarios.md` and model output are size-capped and validated before use. The model has no tools: it can only return text. |

### What it cannot protect against

This is a browser app, so malware on your computer, a malicious browser extension with access to the page, or someone using your unlocked browser can still get a key that is held in the page. **Don't use it on shared computers.** If you want the key to never enter page JavaScript, the alternative is a local proxy that holds the key server-side.

### Your practice data

Scores, vocabulary and mistakes are stored in your browser only (per site address) and are not encrypted. They are included in backups you export, but never your key. Run the app at its own address and do not host other apps on the same one, because they would share that storage.

## Reporting a problem

Please report vulnerabilities privately with GitHub's **Report a vulnerability** (the Security tab of this repository) rather than in a public issue. Never include a real API key in a report; if you ever pasted one anywhere by mistake, revoke it with your provider.
