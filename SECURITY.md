# Security

## How API keys are handled
- You paste your own provider key; it is held **in memory only**. It is never written to `localStorage`,
  `sessionStorage`, cookies, URLs, logs or backups, and no server ever receives it: the browser talks to the provider
  directly.
- Optionally the key can be saved **encrypted with a passphrase you choose** (stored in your browser only).
- The page is served with a Content-Security-Policy narrowed to the one provider you pick, so the key can only be sent
  to that provider's API host. The deployed host adds `X-Frame-Options`, HSTS and the other headers in `src/headers.js`.
- Imported backups and `scenarios.md` are size-capped and validated before use. The model has no tools.

## Reporting a problem
Please report vulnerabilities privately with GitHub's **Report a vulnerability** (the Security tab of this repository)
rather than in a public issue. Never include a real API key in a report; if you ever pasted one anywhere by mistake,
revoke it with your provider.
