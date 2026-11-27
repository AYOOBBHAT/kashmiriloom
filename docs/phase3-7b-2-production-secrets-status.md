# Phase 3.7B.2 — Production Secrets Status

**Target Worker:** `kashmiriloom` (absent — API 10007 after audit remediation)  
**Argon2 Worker:** `kashmiriloom-argon2` @ `f47eb319-47c8-4059-830e-15c8fc1d8b8b`  
**Vercel:** remains active production (not modified)  
**Never print secret values.**

Statuses: **CONFIGURED** | **PENDING_MAIN_WORKER** | **OPTIONAL** | **OMIT_ON_PROD** | **PLATFORM** | **N/A**

---

## Cloudflare Worker `kashmiriloom` (caller)

| Variable | Kind | Status | Notes |
| --- | --- | --- | --- |
| `MONGODB_URI` | Secret | **PENDING_MAIN_WORKER** | Prod DB name `kashmiriloom`; `secret put` requires Worker |
| `ADMIN_SESSION_SECRET` | Secret | **PENDING_MAIN_WORKER** | ≥32 chars; distinct from preview |
| `ARGON2_SERVICE_SECRET` | Secret | **PENDING_MAIN_WORKER** | Must **match** value already on `kashmiriloom-argon2` |
| `RAZORPAY_KEY_SECRET` | Secret | **PENDING_MAIN_WORKER** | Test-only path until live authorized |
| `RAZORPAY_WEBHOOK_SECRET` | Secret | **PENDING_MAIN_WORKER** | ≥8 chars |
| `RESEND_API_KEY` | Secret | **PENDING_MAIN_WORKER** | ≥8 chars |
| `GOOGLE_CLIENT_SECRET` | Secret | **OPTIONAL** / PENDING | Needed only if Google OAuth enabled |
| `UPSTASH_REDIS_REST_TOKEN` | Secret | **PENDING_MAIN_WORKER** | Fail-closed rate limits |
| `CLOUDINARY_API_SECRET` | Secret | **OPTIONAL** / PENDING | Uploads only |
| `CLOUDINARY_API_KEY` | Sensitive | **OPTIONAL** / PENDING | Prefer secret; not `NEXT_PUBLIC_` |
| `RAZORPAY_KEY_ID` | Semi-public | **PENDING_MAIN_WORKER** | Prefer secret or var; `rzp_test_*` while live blocked |
| `RAZORPAY_MODE` | Non-secret | **PENDING_MAIN_WORKER** | Use `test` until live path authorized |
| `APP_URL` | Non-secret | **PENDING_MAIN_WORKER** | Canonical https origin (not preview workers.dev) |
| `EMAIL_FROM` | Non-secret | **PENDING_MAIN_WORKER** | Verified Resend sender |
| `UPSTASH_REDIS_REST_URL` | Non-secret | **PENDING_MAIN_WORKER** | `https://…` |
| `CLOUDINARY_CLOUD_NAME` | Non-secret | **OPTIONAL** / PENDING | |
| `GOOGLE_CLIENT_ID` | Non-secret | **OPTIONAL** / PENDING | |
| `NEXTJS_ENV` | Non-secret | Declared in `wrangler.production.jsonc` vars (`production`) | **CONFIGURED** in candidate file only |
| `RATE_LIMIT_KEY_PREFIX` | Non-secret | **OPTIONAL** | Omit or prod-only; **not** `kl-preview:` |
| `PREVIEW_STAGING_GUARD` | Non-secret | **OMIT_ON_PROD** | |
| `PREVIEW_*` / `PHASE2F_*` | Non-secret | **OMIT_ON_PROD** | |
| `CUSTOMER_SESSION_SECRET` | — | **N/A** | Not used; Mongo hashed tokens |
| `OPEN_NEXT_ORIGIN` | Non-secret | **PLATFORM** | Set by OpenNext on Workers |
| `VERCEL` | Non-secret | **OMIT_ON_PROD** (CF) | Vercel platform only |
| `ARGON2_HASHER` | Binding | Declared → `kashmiriloom-argon2` | Not a Wrangler secret |

---

## Cloudflare Worker `kashmiriloom-argon2`

| Variable | Status |
| --- | --- |
| `ARGON2_SERVICE_SECRET` | **CONFIGURED** (`secret_text`; value not shown) |

Matching caller secret on `kashmiriloom`: **PENDING_MAIN_WORKER** (do not create a second unrelated secret; reuse the same value securely after Worker exists).

---

## Preview Worker `kashmiriloom-preview` (names only; not modified)

Secrets present (names): `ADMIN_SESSION_SECRET`, `APP_URL`, `ARGON2_SERVICE_SECRET`, Cloudinary trio, `EMAIL_FROM`, Google pair, `MONGODB_URI`, `NEXTJS_ENV`, `PREVIEW_STAGING_GUARD`, `RATE_LIMIT_KEY_PREFIX`, Razorpay set, `RESEND_API_KEY`, Upstash pair.

Production must **not** copy these values. Preview Argon2 secret is for **probe**, not production hasher.

---

## Configuration gate

```text
wrangler secret put <NAME> -c wrangler.production.jsonc
```

**Blocked until** authorized first deploy of `kashmiriloom` (or equivalent Worker creation under separate auth).  
Non-interactive `secret put` against a missing Worker can auto-create a stub — **do not use** before deploy authorization.

---

## Incident (this phase)

Probe `wrangler secret put MONGODB_URI --name kashmiriloom` in non-interactive mode auto-created stub Worker `kashmiriloom` (versions `839b7eb7-…` / `63df6824-…`) with an empty/unknown `MONGODB_URI` upload.  
**Remediation:** `wrangler delete kashmiriloom --force` immediately. Post-delete: Worker absent (10007). No DO migration from `wrangler.production.jsonc` was applied. Argon2/preview unchanged.
