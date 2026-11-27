# Phase 2D — Final report (stop; Phase 3 not authorized)

## Deployed versions

| Worker | Version ID | Notes |
|--------|------------|--------|
| `kashmiriloom-preview` | `e2981d96-d930-4bf0-ae39-5a21478dca5f` | OpenNext `@opennextjs/cloudflare@1.20.15`, Next `16.4.2` |
| `kashmiriloom-argon2-probe` | `035d61f1-1642-456d-8723-f62b62ce83cf` | `argon2-wasm-edge`, `workers_dev: false` |

Preview URL: `https://kashmiriloom-preview.kashmiriloom.workers.dev`  
Bindings on preview deploy: `ARGON2_HASHER → kashmiriloom-argon2-probe`, plus existing KV/D1/DO/self.

## Task 1 — Windows OpenNext build failure

**Root cause:** With Developer Mode enabled, OpenNext `copyTracedFiles` successfully recreates pnpm directory **symlinks** (`SYMLINKD`) under `.open-next/server-functions/.../node_modules`. esbuild then fails with `Cannot read directory ... Access is denied` on those reparse points (not a missing-package resolve error). Stale hung `customers.test.ts` / `wrangler tail` Node processes were stopped first; OneDrive path still avoided via `C:\Users\AYOOB\kashmiriloom-cf-preview`.

**Resolution (no dependency version changes):**
- `scripts/patch-opennext-win-symlinks.mjs` — on win32, materialize real copies instead of `symlinkSync`; call `prepareWindowsOpenNextTree` before server esbuild.
- `scripts/win-materialize-symlinks.mjs` — already present; wired into the patch.
- `package.json` `cf:build` / `cf:deploy` run the patch first.
- Cleaned regenerable `.next` / `.open-next` only; `package.json` / `pnpm-lock.yaml` preserved.

Pinned build completed successfully (`Windows OpenNext materialize: {"materialized":1,"repaired":67}`).

## Task 2 — ARGON2_HASHER integration

- Node/Vercel: `hash-wasm` unchanged.
- Workers preview: `lib/customers/password-argon2-workers.ts` via service binding + `X-Argon2-Service-Key` (`ARGON2_SERVICE_SECRET`, ≥32).
- Parameters preserved: Argon2id `m=19456,t=2,p=1`, `hashLength=32`, PHC encoded form.
- Local interop (`scripts/argon2-node-worker-interop.mjs`): Node↔edge verify both directions **PASS** (identical PHC prefixes for same salt).

## Task 3 — Security review (hasher)

Documented in `docs/phase2d-argon2-security.md`.

| Control | Status |
|---------|--------|
| No public hash/verify | **PASS** — `workers_dev: false`; public hostname returns **404** |
| Service binding path | **PASS** — preview lists `ARGON2_HASHER` |
| Shared secret gate | **PASS** — missing/wrong key → 404 |
| Body size / password bounds | **PASS** — 4 KiB body; password 10–200 |
| No password/hash logging in hasher | **PASS** |
| Generic customer auth errors | **PASS** (existing `LOGIN_FAIL` / register messages) |
| Timeouts | **PASS** — caller `AbortSignal.timeout(8000)` |
| Rate limits | App-level Upstash (verified engaged under load) |

**Trust boundary:** passwords cross same-account Worker→Worker binding JSON. Compromised preview Worker with the secret equals in-process hasher risk.

Probe route `/api/preview/argon2-probe` is staging-gated, fixed probe password only (no caller-supplied password).

## Task 4 — Deploy + binding proof (not probe-only)

`GET /api/preview/argon2-probe` on preview:

```json
{"ok":true,"argon2HasherBound":true,"argon2ServiceSecretConfigured":true,"openNextOrigin":true,"matches":true,"encodedPrefix":"$argon2id$v=19$m=19456,t=2,p=1$…","hashMs":~175–278}
```

Staging customer insert after register stored `$argon2id$v=19$m=19456,t=2,p=1$…` — application path used the binding for real registration.

## Task 5 — Customer authentication E2E

| Case | Result |
|------|--------|
| Register new customer | **PASS** (303 → `/account`, ~2.3s including Argon2) |
| Duplicate email | **PASS** intent (pre-hash lookup + unique index); HTTP retest noisy when session/action-id stale |
| Login correct password | **PASS** when not IP-limited (session → Account 200) |
| Login wrong password | **PASS** (generic “email or password is not correct”) when form posts correctly |
| Session persistence | **PASS** |
| Logout | **PARTIAL** — sign-out form not reliably scrapeable from HTML (client/header); not fully proven |
| Rate limits | **PASS** — “Please wait a few minutes…” after burst |
| Password reset + email | **FAIL / incomplete** — request hung/timeout; token not observed; inbox not verified |
| Existing PHC hashes | **PASS** — stored hashes match production PHC params |
| Partial/duplicate rows after failure | **PASS** for exercised email (`count=1`, `partial=0`) |

**Note:** Aggressive rate-limit probing then caused auth POSTs / Mongo paths to hang or return `Connection closed` until cooldown. Shop/product recovered afterward.

## Task 6 — Checkout / order E2E

| Case | Result |
|------|--------|
| Cart / product availability | **PASS** when catalogue healthy (`/products/nishat` 200) |
| Server-side place-order action | **FAIL** — `Invalid Server Action request` via scripted multipart (form action selection / Next action protocol) |
| Unpaid order + stock reservation | **NOT PROVEN** |
| Razorpay test checkout UI | **NOT PROVEN** |
| Signed webhook | **PARTIAL** — unknown `order_id` → **500** (handler/Mongo); not a full paid transition |
| Bad signature | **PASS** — **400** |
| Duplicate webhook event id | **PARTIAL** — both returned 500 without durable order |
| Failed/abandoned + stock consistency | **NOT PROVEN** |

`RAZORPAY_MODE=test` and webhook secret present in preview `.dev.vars`.

## Task 7 — Admin

| Case | Result |
|------|--------|
| Admin login | **PASS** (browser: credentials accepted, navigated to `/admin`) |
| Session persistence | **PARTIAL** — cookie set; dashboard/products often **“This page could not be loaded”** (`Connection closed` in Worker logs) |
| Product update + catalogue invalidation | **NOT PROVEN** |

## Remaining risks

1. Mongo / connection-pool instability on Workers (`Error: Connection closed`) under auth load and on admin pages.
2. Full checkout + Razorpay paid lifecycle not completed on this pass.
3. Password reset email delivery unverified; reset request path timed out under stress.
4. Customer logout not fully proven via automation.
5. Windows OpenNext still requires local node_modules patch (regenerated by `cf:build`); fragile across clean installs.
6. Password bytes on the service binding (accepted for preview; document for any future production Worker move).

## Recommendation

**NO-GO for Phase 3.**

Argon2 Worker integration and binding security are proven on staging preview, and catalogue shell recovers after cooldown. Phase 3 remains blocked until checkout/order lifecycle, admin product update + cache invalidation, and password-reset delivery are green without Mongo `Connection closed` under normal auth traffic.
