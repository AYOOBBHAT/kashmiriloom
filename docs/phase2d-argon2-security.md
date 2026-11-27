# Phase 2D — ARGON2_HASHER trust boundary

## Boundary

- **Caller:** `kashmiriloom-preview` (OpenNext Worker) via Cloudflare **service binding** `ARGON2_HASHER`.
- **Callee:** `kashmiriloom-argon2-probe` (Argon2id hasher Worker).
- **Production (Vercel):** does **not** use this binding; customer passwords stay on `hash-wasm` in-process.

## Password handling

Passwords cross the binding as JSON in a same-account Worker-to-Worker request. They are not sent to a public hostname when `workers_dev` is false and routes are absent. The callee requires header `X-Argon2-Service-Key` matching secret `ARGON2_SERVICE_SECRET` (≥32 chars). Missing/wrong key → HTTP 404 (no algorithm oracle).

Bodies are capped at 4 KiB. Password length must be 10–200 characters. Errors returned to the caller are generic (`hash-failed`, `invalid-password`); the preview app continues to surface generic customer auth messages.

## Logging

Hasher responses do not include plaintext passwords. Preview diagnostics (`PREVIEW_AUTH_TIMING`) log stage names and timings only, never secrets or full hashes (encoded prefix only when probing).

## Implications

A compromised preview Worker that holds `ARGON2_SERVICE_SECRET` can hash/verify arbitrary passwords through the binding. That is the same trust level as hosting the WASM hasher inside the preview isolate. Public internet callers without the secret receive 404.
