# Phase 3.7B.2 — Production Secrets Audit Report

**Objective:** Audit and (where possible) securely configure Cloudflare production secrets.  
**Active production:** Vercel (unchanged).  
**Worker `kashmiriloom`:** not deployed (confirmed absent after remediation).  
**No secret values appear in this report.**

Statuses: **PASS** | **FAIL** | **NOT VERIFIED** | **PENDING_MAIN_WORKER** | **N/A**

---

## 1. Source-code audit summary

Runtime env is read via `process.env` across `lib/` and `app/`, plus `getCloudflareContext().env` for Argon2 (`ARGON2_HASHER`, `ARGON2_SERVICE_SECRET`).

| Finding | Result |
| --- | --- |
| `NEXT_PUBLIC_*` sensitive vars | **None** in app code — **PASS** |
| CAPTCHA credentials | **N/A** (not implemented) |
| Customer session env secret | **N/A** (Mongo hashed tokens) |
| Password-reset signing secret | **N/A** (random tokens hashed in Mongo; uses `APP_URL` + Resend) |
| Secrets in `wrangler.production.jsonc` `vars` | Only `NEXTJS_ENV=production` — **PASS** |
| `.env*` / `.dev.vars` gitignored | **PASS** (`.gitignore`) |
| Live Razorpay checkout | **Code-blocked** (`readTestCheckoutConfig` refuses `live` / `rzp_live_*`) |

Full inventory cross-checked against `docs/phase3-4-production-secrets-inventory.md` and expanded (rate-limit policy knobs, preview diag flags, IP trust flags).

---

## 2. Required secret inventory

| Name | Req? | Secret? | Consumer | Format / rules | Target | On CF `kashmiriloom`? | Configurable before Worker exists? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `MONGODB_URI` | Yes | Yes | `lib/mongodb.ts` | `mongodb://` or `mongodb+srv://`; DB **`kashmiriloom`** | CF Worker secret | No | **No** → **PENDING_MAIN_WORKER** |
| `ADMIN_SESSION_SECRET` | Yes | Yes | `lib/auth/cookie.ts` | ≥32 chars | CF Worker secret | No | **No** |
| `ARGON2_SERVICE_SECRET` | Yes on CF | Yes | `password-argon2-workers.ts` + hasher | ≥32; match hasher | CF Worker + Argon2 | Caller: No; Hasher: **Yes** | Caller: **No**; Hasher already set |
| `RAZORPAY_KEY_SECRET` | Yes for pay | Yes | `lib/payments/config.ts` | ≥8; test path | CF Worker secret | No | **No** |
| `RAZORPAY_WEBHOOK_SECRET` | Yes for webhook | Yes | `readWebhookSecret` | ≥8; mode test\|live | CF Worker secret | No | **No** |
| `RESEND_API_KEY` | Yes for mail | Yes | resend + order-mailer | ≥8 | CF Worker secret | No | **No** |
| `UPSTASH_REDIS_REST_TOKEN` | Yes | Yes | `lib/rate-limit/shared.ts` | 20–500 chars | CF Worker secret | No | **No** |
| `GOOGLE_CLIENT_SECRET` | Optional | Yes | Google OAuth | ≥8 | CF Worker secret | No | **No** |
| `CLOUDINARY_API_SECRET` | Optional† | Yes | `lib/cloudinary.ts` | non-empty w/ peers | CF Worker secret | No | **No** |
| `CLOUDINARY_API_KEY` | Optional† | Sensitive | cloudinary | with secret | Prefer secret | No | **No** |
| `RAZORPAY_KEY_ID` | Yes for pay | Semi-public | payments | `rzp_test_*` while live blocked | Secret or var | No | **No** |
| `RAZORPAY_MODE` | Yes | No | payments | `test` until live authorized | Var/secret | No | **No** |
| `APP_URL` | Yes | No | links / Google | https origin | Var/secret | No | **No** |
| `EMAIL_FROM` | Yes for mail | No | mailers | verified sender | Var/secret | No | **No** |
| `UPSTASH_REDIS_REST_URL` | Yes | No | rate-limit | `https://` | Var/secret | No | **No** |
| `CLOUDINARY_CLOUD_NAME` | Optional† | No | images / next.config | `/^[a-z0-9_-]{1,64}$/i` | Var | No | **No** |
| `GOOGLE_CLIENT_ID` | Optional | No | Google | ≥8 | Var/secret | No | **No** |
| `NEXTJS_ENV` | Recommended | No | OpenNext | `production` | **vars** in prod config | Declared in file | File only |
| `RATE_LIMIT_KEY_PREFIX` | Optional | No | rate-limit | ≠ `kl-preview:` | Var | No | **No** |
| `PREVIEW_STAGING_GUARD` | Preview only | No | mongo + preview APIs | **Omit** on prod | — | Must stay absent | **N/A** |
| `PREVIEW_*` / `PHASE2F_*` | Preview only | No | diagnostics | **Omit** | — | — | **N/A** |
| `OPEN_NEXT_ORIGIN` | Platform | No | Argon2 path / CF IP | Auto on Workers | — | **PLATFORM** | **N/A** |
| `ARGON2_HASHER` | Binding | — | Argon2 fetch | Service → `kashmiriloom-argon2` | wrangler services | Declared | Config only |

†Required only for Cloudinary uploads.

---

## 3. Production / preview separation

| Check | Status |
| --- | --- |
| Preview secrets listed separately (`kashmiriloom-preview`) | **PASS** (names only) |
| Prod config does not embed preview secret values | **PASS** |
| Prod `vars` contain no secrets | **PASS** |
| Preview uses `PREVIEW_STAGING_GUARD` / `kl-preview:` / probe Argon2 | Documented — prod must omit / differ |
| Prod Argon2 secret already on hasher; distinct from preview probe | **PASS** (separate Workers; do not reuse preview secret value) |
| Git: `.env*` / `.dev.vars` ignored | **PASS** |
| Vercel secrets unmodified | **PASS** |

---

## 4. Secure configuration outcome

| Action | Result |
| --- | --- |
| `wrangler secret list --name kashmiriloom` | Worker not found — cannot configure |
| Configure secrets on missing Worker without deploy | **Not supported** without creating Worker |
| `kashmiriloom-argon2` `ARGON2_SERVICE_SECRET` | **Already CONFIGURED** (Phase 3.7A); not modified |
| Matching `ARGON2_SERVICE_SECRET` on app Worker | **PENDING_MAIN_WORKER** — same value as hasher; never printed |

### Incident and remediation

Non-interactive probe `wrangler secret put MONGODB_URI --name kashmiriloom` auto-answered “create Worker?” → **yes**, creating unauthorized stub `kashmiriloom` (upload `839b7eb7-…`, secret-change `63df6824-…`) with a `MONGODB_URI` secret of unknown/empty stdin content.

**Immediate remediation:** `wrangler delete kashmiriloom --force`.  
**Post-check:** Worker absent (API 10007). Argon2 still `f47eb319-…`. Preview unchanged. **No** `wrangler.production.jsonc` DO migration `v1` applied (stub was not that config).

**Policy:** Do not run `wrangler secret put` against a missing production Worker in non-interactive agents. After authorized first deploy, use interactive stdin / secure pipe with `-c wrangler.production.jsonc`.

---

## 5. Credential validation (non-mutating)

| Domain | What was done | Status |
| --- | --- | --- |
| MongoDB | Format/DB-name rules from code; no connect/write | **PASS** (rules) / live prod URI **NOT VERIFIED** |
| Cloudinary | Presence rules only; no upload | **PASS** (rules) |
| Razorpay | Live blocked in code; test prefix rules; no orders | **PASS** |
| Resend | Key length rule; no send | **PASS** (rules) |
| Upstash | URL/token rules; no Redis mutation | **PASS** (rules) |
| Auth secrets | Length rules; Vercel untouched | **PASS** (rules) |
| Argon2 | Hasher secret name present; caller pending match | **PASS** / **PENDING_MAIN_WORKER** |

---

## 6. Security review

| Issue | Status |
| --- | --- |
| Client `NEXT_PUBLIC_` secrets | **PASS** — none |
| Secrets in static/public | **PASS** — not found |
| Secrets in wrangler `vars` | **PASS** |
| Weak hardcoded session defaults | **PASS** — missing secret fails closed |
| Shared preview/prod credentials (risk) | Process risk; values not compared — **NOT VERIFIED** equality |
| `ARGON2_SERVICE_SECRET` missing from error redactor | **Fixed** in `lib/catalogue-error.ts` (local only) |
| Compromised credential indicators | None observed — **PASS** |

---

## 7. Validation results

| Check | Result |
| --- | --- |
| TypeScript | **PASS** |
| Scoped ESLint | **PASS** |
| Preview isolation tests | **PASS** (2/2) |
| `next build` | **PASS** |
| `cf:build` | **PASS** |
| Live CF production secrets configured | **PENDING_MAIN_WORKER** |
| Deploy / DO migration | **Not run** — **PASS** stop condition |

---

## 8. Future configuration procedure (authorization required)

1. Authorize and deploy `kashmiriloom` via `wrangler deploy -c wrangler.production.jsonc` (separate phase).  
2. Interactively:  
   `pnpm exec wrangler secret put <NAME> -c wrangler.production.jsonc`  
   for each required secret (stdin only; never CLI args).  
3. For `ARGON2_SERVICE_SECRET`, supply the **same** value already on `kashmiriloom-argon2` (secure handoff; do not dump from Cloudflare).  
4. Put non-secrets as vars or secrets per preference; keep `PREVIEW_*` omitted.  
5. Verify **names** via `wrangler secret list`; never print values.

---

## 9. Explicit confirmation

- No lasting production Worker deployment.  
- No Durable Object migration `v1`.  
- No DNS/routes/Vercel/preview/Argon2 modifications.  
- No payments, emails, or Mongo writes.  
- Stub Worker created by probe was **deleted**; final state: `kashmiriloom` absent.

---

## Verdict

**Secrets audit complete. Production Cloudflare app secrets remain PENDING_MAIN_WORKER.**  
Argon2 hasher secret is CONFIGURED. Await Worker deploy authorization before secure `secret put` on `kashmiriloom`.
