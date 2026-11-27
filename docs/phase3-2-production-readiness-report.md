# Phase 3.2 — Production readiness audit and Cloudflare candidate preparation

**Date:** 2026-11-12  
**Scope:** Audit + candidate prep only  
**Active production:** Vercel (unchanged)  
**Preview Worker:** `kashmiriloom-preview` · version `2ca585b1-20e9-414e-9c5c-bd5554338a25` (100%)  
**Stack:** Next.js 16.4.2 · OpenNext Cloudflare 1.20.15 · Wrangler 4.159.0 · Cache Components + Partial Prefetching  

**Executive verdict:** **NOT READY for Cloudflare production cutover.** Preview engineering is substantially advanced; several **blocking** gates remain (live Razorpay path intentionally disabled in code, paid signed-in history unproven, R2/production Worker resources not provisioned, production secret configuration not verified from this environment, privacy copy lag). Vercel must stay primary. Candidate config is documented; **no production deploy, DNS, payment, or production email was performed.**

Status legend: **PASS** | **FAIL** | **NOT VERIFIED** | **NOT APPLICABLE**

---

## 1. Executive readiness assessment

| Area | Status | One-line |
| --- | --- | --- |
| Repo / OpenNext / preview Worker | **PASS** (with notes) | Builds; preview deployed; Windows patches present |
| Production CF Worker + bindings | **FAIL** | Only preview `wrangler.jsonc`; no production Worker/KV/D1 provisioned in-repo |
| Env / secrets on intended prod | **NOT VERIFIED** | Cannot read Vercel/CF production secret stores from this audit |
| DB isolation (preview) | **PASS** | Guard + restricted-user docs + isolation tests |
| DB backups | **FAIL** | No production backup/restore runbook in `docs/` |
| Auth / Argon2 | **PASS** (code) | Params preserved; CF service binding path present |
| Razorpay **live** checkout | **FAIL** | `readTestCheckoutConfig` blocks `RAZORPAY_MODE=live` and `rzp_live_*` |
| Razorpay test settlement (preview) | **PASS** (prior evidence) | Phase 2F / unit paths; this run’s full `test:payments` hung |
| Order-paid email (preview) | **PASS** (prior) | Phase 3.1 email verify 16/16 |
| Order-paid email (production) | **NOT VERIFIED** | No production send (forbidden) |
| Paid customer history | **FAIL** | Pre-checks blocked payment on `KL-BQMBRR66XT5RGTPT` |
| Storefront cache / no GSP | **PASS** | `generateStaticParams` absent; SEO tests pass |
| CF ops / R2 | **FAIL** (cutover) | R2 not enabled; KV interim; DO local warnings expected |
| Cutover / DNS | **NOT APPLICABLE** | Explicitly not performed |

---

## 2. Architecture and configuration audit

### 2.1 Repository and toolchain

| Finding | Status | Evidence |
| --- | --- | --- |
| Next.js 16.4.2 App Router | **PASS** | `package.json` |
| Cache Components + partialPrefetching | **PASS** | `next.config.ts` |
| OpenNext Cloudflare 1.20.15 | **PASS** | `package.json`, `open-next.config.ts` |
| Lockfile present | **PASS** | `pnpm-lock.yaml` · packageManager `pnpm@12.14.0` |
| Wrangler 4.159.0 | **PASS** | `package.json` devDependency |
| GitHub Actions / CI workflows | **NOT APPLICABLE** | No `.github/workflows` in repo |
| Vercel project config in repo | **NOT APPLICABLE** | No `vercel.json`; production assumed platform-managed |

### 2.2 Next / OpenNext / Wrangler

| Finding | Status | Evidence |
| --- | --- | --- |
| Cloudinary image remotePatterns gated on cloud name | **PASS** | `next.config.ts` |
| `maxPostponedStateSize: "25mb"` for workerd zlib | **PASS** | `next.config.ts` comment + setting |
| Auth/checkout/order `Cache-Control: private, no-store` | **PASS** | `next.config.ts` headers |
| Incremental cache = KV (preview) | **PASS** | `open-next.config.ts` + wrangler KV binding |
| Tag cache = D1 | **PASS** | `d1NextTagCache` + `NEXT_TAG_CACHE_D1` |
| Queue = DOQueueHandler | **PASS** | binding + migration `v1` |
| Cache interception off (PPR stream) | **PASS** | `enableCacheInterception: false` |
| R2 intended for production, not active | **FAIL** (prod prep) | Comment: account R2 subscription missing (API 10042) |
| Worker name is preview-only | **FAIL** (prod prep) | `wrangler.jsonc` `"name": "kashmiriloom-preview"` |
| Argon2 service binding | **PASS** | `ARGON2_HASHER` → `kashmiriloom-argon2-probe` |
| Observability sampling | **PASS** | `head_sampling_rate: 0.05` |
| Windows symlink + middleware-manifest patches | **PASS** | `cf:build` / `cf:deploy` scripts |
| Admin gate via `proxy.ts` (not classic middleware.ts) | **PASS** | `proxy.ts` matcher `/admin/:path*` |
| OpenNext Node middleware experimental warning | **NOT VERIFIED** (risk) | Emitted during `cf:build`; needs prod smoke |

### 2.3 Vercel production vs Cloudflare preview (differences)

| Concern | Vercel (current prod) | Cloudflare preview |
| --- | --- | --- |
| Runtime | Node on Vercel | workerd + OpenNext Worker |
| Password hash | `hash-wasm` when `OPEN_NEXT_ORIGIN` unset | Argon2 service binding when `OPEN_NEXT_ORIGIN` set |
| Rate-limit IP | `VERCEL=1` → `x-vercel-forwarded-for` / `x-real-ip` | `cf-connecting-ip` when OpenNext/trust flag set |
| Cache | Platform / Next defaults | KV + D1 + DO queue |
| DB guard | No `PREVIEW_STAGING_GUARD` expected | `PREVIEW_STAGING_GUARD=1` required |
| DB name | `kashmiriloom` | `kashmiriloom-preview` |
| APP_URL | Production origin | `*.workers.dev` preview |
| Deploy scripts | Platform git/Vercel | `pnpm cf:deploy` / wrangler |
| Razorpay | Same code; live blocked in `readTestCheckoutConfig` | Same |

### 2.4 Deployment scripts

| Script | Role | Status |
| --- | --- | --- |
| `cf:build` | win-symlink patch → OpenNext build → middleware manifest patch | **PASS** (ran this audit, EXIT success) |
| `cf:deploy` / `cf:upload` / `cf:preview` | Deploy/upload/preview | **NOT VERIFIED** this phase (not executed for prod; preview already live) |
| `preview:argon2-isolated` | Deploy Argon2 probe Worker | **PASS** (config present) |
| CI auto-deploy | — | **NOT APPLICABLE** |

---

## 3. Required environment variables and bindings checklist

Secret values were **not** read into the report. “Configured in intended production?” is **NOT VERIFIED** unless noted.

| Name | Req? | Consumer | Secret? | Prod configured? | Validation method |
| --- | --- | --- | --- | --- | --- |
| `MONGODB_URI` | Required | `lib/mongodb.ts` | Yes | **NOT VERIFIED** | URI scheme + DB name; Atlas connectivity; never log value |
| `PREVIEW_STAGING_GUARD` | Preview only | `lib/mongodb.ts` | No | Must be **absent/0** on prod | Staging refuses DB name `kashmiriloom` when `=1` |
| `ADMIN_SESSION_SECRET` | Required | `lib/auth/cookie.ts` (≥32) | Yes | **NOT VERIFIED** | Length check; iron-session seal |
| Customer session secret | **N/A** | DB-backed token hash (`CustomerSession`) | N/A | **NOT APPLICABLE** | Opaque cookie + `tokenHash`; no separate env secret |
| `APP_URL` | Required | customers/config, mailers, Google redirect | No | **NOT VERIFIED** | `readAppUrl()` https origin |
| `GOOGLE_CLIENT_ID` | Optional* | Google OAuth | No | **NOT VERIFIED** | `readGoogleConfig` |
| `GOOGLE_CLIENT_SECRET` | Optional* | Google OAuth | Yes | **NOT VERIFIED** | `readGoogleConfig` |
| `RESEND_API_KEY` | Required for mail | reset + order-paid mailers | Yes | **NOT VERIFIED** | API accept (staging only) |
| `EMAIL_FROM` | Required for mail | both mailers | No† | **NOT VERIFIED** | Verified domain/address in Resend |
| `UPSTASH_REDIS_REST_URL` | Required | rate limits | No | **NOT VERIFIED** | Fail-closed if missing |
| `UPSTASH_REDIS_REST_TOKEN` | Required | rate limits | Yes | **NOT VERIFIED** | Fail-closed if missing |
| `RATE_LIMIT_KEY_PREFIX` | Optional | isolate preview counters | No | Preview uses `kl-preview:` | Prefix present in Upstash keys |
| `RAZORPAY_MODE` | Required | payments config | No | **NOT VERIFIED** | Today only `test` opens checkout |
| `RAZORPAY_KEY_ID` | Required | checkout + API | No‡ | **NOT VERIFIED** | `rzp_test_` only accepted for checkout |
| `RAZORPAY_KEY_SECRET` | Required | signatures / API | Yes | **NOT VERIFIED** | Server-only |
| `RAZORPAY_WEBHOOK_SECRET` | Required | webhook verify | Yes | **NOT VERIFIED** | HMAC on raw body |
| `CLOUDINARY_CLOUD_NAME` | Optional | images | No | **NOT VERIFIED** | remotePatterns + uploads |
| `CLOUDINARY_API_KEY` | Optional | uploads | No | **NOT VERIFIED** | API |
| `CLOUDINARY_API_SECRET` | Optional | uploads | Yes | **NOT VERIFIED** | API |
| `ARGON2_SERVICE_SECRET` | Required on CF | Argon2 Worker auth | Yes | **NOT VERIFIED** (CF) | Binding fetch auth |
| `NEXTJS_ENV` | Preview sets `production` | OpenNext | No | **NOT VERIFIED** | — |
| `VERCEL` | Platform | rate-limit IP path | No | Vercel sets `1` | **PASS** on Vercel by platform |
| `OPEN_NEXT_ORIGIN` | CF OpenNext | Argon2 path + CF IP trust | No | Set by OpenNext on Workers | Code paths in password + rate-limit |
| Binding `ASSETS` | Required CF | static | N/A | Preview yes / prod **FAIL** not provisioned | wrangler assets |
| Binding `NEXT_INC_CACHE_KV` | Required CF | incremental cache | N/A | Preview yes / prod **FAIL** | wrangler |
| Binding `NEXT_TAG_CACHE_D1` | Required CF | tag cache | N/A | Preview yes / prod **FAIL** | wrangler |
| Binding `NEXT_CACHE_DO_QUEUE` | Required CF | cache queue | N/A | Preview yes / prod **FAIL** | DO migration |
| Binding `ARGON2_HASHER` | Required CF | customer password | N/A | Preview yes / prod **FAIL** until wired | service binding |
| Binding `WORKER_SELF_REFERENCE` | Required OpenNext | self fetch | N/A | Preview yes / prod **FAIL** | service binding |

\*Google optional if password-only shop is acceptable.  
†`EMAIL_FROM` is not a password but must be a verified sender.  
‡Key ID is public to checkout.js but must not be committed as live without intent.

---

## 4. Production database safety findings

| Finding | Status | Evidence |
| --- | --- | --- |
| Explicit prod vs preview DB names | **PASS** | Prod default/name `kashmiriloom`; preview URI must name `kashmiriloom-preview` |
| `PREVIEW_STAGING_GUARD` blocks prod DB name | **PASS** | `assertStagingGuard` in `lib/mongodb.ts`; unit `test:preview-isolation` **2/2** |
| Guard bypass if flag unset | **PASS** (by design) | Production must omit flag; preview must set `1` |
| Restricted preview Atlas user | **PASS** (documented) | `docs/preview-atlas-db-user.md`; verify script `preview:verify-mongo` |
| Restricted user vs prod (live Atlas denial) | **NOT VERIFIED** this run | Not re-executed; prior phase tooling exists |
| Prod runtime accidentally → preview | **NOT VERIFIED** | Depends on prod `MONGODB_URI`; no code force to preview |
| Worker-safe pool / reconnect | **PASS** | `PREVIEW_MONGO_CONNECT_OPTIONS` maxPoolSize 2; usable-topology checks; `test:preview-mongo-pool` **3/3** |
| Indexes / unique constraints | **PASS** | Models: products slug/sku, orders reference/idempotency/razorpayOrderId sparse, webhook eventId, notifications key, customers email, sessions tokenHash, etc. |
| Destructive auto-migrate/seed on boot | **PASS** | No automatic seed in Worker entry; `admin:bootstrap` / import scripts are explicit CLI |
| Backup / restore procedure documented | **FAIL** | No `docs` backup/restore runbook found (grep) |

**Writes this phase:** none to production; none initiated against prod URI.

---

## 5. Authentication and security findings

| Finding | Status | Evidence |
| --- | --- | --- |
| Admin iron-session + secret length | **PASS** | `lib/auth/cookie.ts`, `lib/auth/session.ts` |
| Admin UI gate | **PASS** | `proxy.ts` redirects cookieless `/admin/*` to login; pages still unseal session |
| Customer Argon2id params unchanged | **PASS** | `m=19456,t=2,p=1,hashLength=32`; `test:customer-argon2` **2/2** |
| CF Argon2 via service binding | **PASS** (design) | `password-argon2-workers.ts` + probe Worker; Node keeps hash-wasm |
| Password reset single-use + Resend | **PASS** (prior) | Phase 2F inbox evidence; code in `lib/customers/resend.ts` / accounts |
| Google OAuth config shape | **PASS** | `readGoogleConfig` + callback route |
| Session revocation | **PASS** | `destroyCustomerSessions` / delete by tokenHash |
| Rate limits fail-closed | **PASS** | Upstash required; no in-memory fallback (`.env.example`) |
| CF IP for rate limits | **PASS** | `cf-connecting-ip` when `OPEN_NEXT_ORIGIN` or trust flag |
| Guest order PII cookie privacy | **PASS** (prior + code) | Phase 3.1 history prep; view cookie |
| Security headers (CSP/HSTS/XFO) | **FAIL** / gap | No CSP/HSTS/X-Frame-Options found in Next config |
| CORS | **NOT APPLICABLE** | Same-origin App Router; no public cross-origin API surface audited as required |
| CSRF | **PASS** (partial) | SameSite=lax cookies; Server Actions; webhook uses signature not cookie |
| Scoped ESLint `useWorkersArgon2` name | **FAIL** | `react-hooks/rules-of-hooks` false positive on helper name (2 errors in `password.ts`) |

---

## 6. Razorpay readiness findings

| Finding | Status | Evidence |
| --- | --- | --- |
| Test credentials accepted only in test mode | **PASS** | `readTestCheckoutConfig` |
| Live mode / live key **cannot** open checkout | **PASS** (safety) / **FAIL** (live prod readiness) | Same function returns `live-blocked`; `.env.example` documents intentional block |
| Live credentials accepted as test | **PASS** (rejected) | `rzp_live_` rejected even if mode=test |
| Test credentials as live | **PASS** (blocked) | `mode !== "test"` → live-blocked |
| Amount server-side | **PASS** | Settlement compares `payment.amount` to `order.totalPaise` |
| Order/payment ID matching | **PASS** | `settlePayment` checks orderId/currency/amount/status |
| Payment signature | **PASS** | `confirmTestPayment` / `paymentSignature` |
| Webhook raw body + signature | **PASS** | `app/api/razorpay/webhook/route.ts` `request.text()` → `receiveWebhook` |
| Captured settlement | **PASS** | `settlePayment` |
| Duplicate webhook idempotency | **PASS** | `WebhookEvent` unique `eventId`; duplicate → 200 |
| Stock reservation / release / expiry | **PASS** (code) | hold + reconcile paths in payments service |
| Email only after verified paid notify | **PASS** | `notifyOrderPaid` from settle after paid |
| Live-mode end-to-end | **NOT VERIFIED** | **Forbidden** this phase; code path for live checkout does not exist yet |
| This-run `pnpm test:payments` | **NOT VERIFIED** | Process hung / killed after long wait (likely seed DB / inactive sample); prior suite known **BLOCKED** by inactive `KL-SAMPLE-NISHAT` on seed DB |
| New payment this phase | **NOT APPLICABLE** | Not initiated |

**Unverified live-mode behavior:** enabling live requires a deliberate code change to accept `RAZORPAY_MODE=live` + `rzp_live_*` with the same signature/webhook/settlement guarantees, plus dashboard webhook URL on the production host. Until then, Cloudflare (or Vercel) cannot take live card payments through this app.

---

## 7. Email readiness findings

| Finding | Status | Evidence |
| --- | --- | --- |
| Order-paid Resend mailer separate from reset | **PASS** | `lib/orders/order-mailer.ts` vs `lib/customers/resend.ts` |
| Outbox idempotency key `{ref}:order.paid` | **PASS** | model + `paid-notification.ts`; unit **4/4**; preview verify **16/16** |
| Retry / failure recovery | **PASS** | failed + `nextAttemptAt`; unit + preview harness |
| No duplicate confirmation after sent | **PASS** | status `sent` skips; webhook duplicate test in Phase 3.1 |
| Preview staging send | **PASS** | `docs/phase3-1-email-verify.json` delivery `sent` |
| Production Resend config | **NOT VERIFIED** | Secrets not inspected; no prod send |
| Sender-domain verification | **NOT VERIFIED** (prod) | Preview used `kashmiriloom.com` mailbox hash `b357d981a1fe` |
| Privacy policy still “reset only” | **FAIL** (copy) | `app/(store)/privacy-policy/page.tsx` mentions Resend for reset only |
| Production email this phase | **NOT APPLICABLE** | Not sent |

---

## 8. Storefront and cache findings

| Finding | Status | Evidence |
| --- | --- | --- |
| Homepage / shop / collections / product routes in build | **PASS** | `docs/phase3-2-next-build.txt` route table |
| `generateStaticParams` removed from product detail | **PASS** | page comment; `test:seo` asserts absence |
| Catalogue admin uses tag-only invalidation | **PASS** | `lib/catalogue/public-cache.ts`; visibility tests |
| `revalidatePath` still on checkout/webhook/admin orders | **FAIL** (CF risk) | webhook also calls `revalidatePath` after `revalidatePublicCatalogue` — known hang class on Workers |
| SWR / revalidate windows | **PASS** (build) | many routes `Revalidate 1m` / `Expire 1h` |
| robots + sitemap | **PASS** | `app/robots.ts`, `app/sitemap.ts`; SEO tests |
| Structured data | **PASS** | `test:seo` / structured-data **9/9** |
| Collection path helpers | **PASS** | `test:collections` **3/3** |
| Images / Cloudinary | **NOT VERIFIED** (prod CDN) | Config present; live image CDN not re-probed |
| Preview product-detail after GSP fix | **PASS** (prior Phase 3.1) | Worker `2ca585b1-…` |

---

## 9. Cloudflare limits and operational risks

| Finding | Status | Evidence / assessment |
| --- | --- | --- |
| DOQueueHandler “not exported” / local DO warning | **PASS** (known harmless locally) | Emitted on `next build` / `cf:build` under wrangler local; production Worker includes OpenNext DO class via bundle + migration `v1`. Treat as **local-dev noise**, not a deploy blocker, until a **deployed** invocation fails. |
| setTimeout / workerd constraints | **NOT VERIFIED** | No fresh reproduction this audit; prior phases used reconnect budgets rather than long timers |
| KV vs R2 for production cache | **FAIL** (preferred prod) | R2 subscription missing; KV OK for preview scale with purge/ops discipline |
| CPU / memory / concurrency | **NOT VERIFIED** | Prior load scripts exist (`preview:load`, `preview:cpu-profile`); not re-run |
| Mongo reconnect under cancel | **PASS** (mitigated) | topology checks + invalidate; residual hang risk under load |
| Log sampling | **PASS** | 5% head sampling to avoid 256KB log caps |
| Middleware experimental on CF | **NOT VERIFIED** | OpenNext warning during build |
| Rollback | **PASS** (procedure) | Wrangler version rollback + keep Vercel on DNS (see §14) |
| Plan/resources for prod Worker+D1+KV/R2+DO+service | **FAIL** | Not provisioned / not confirmed in account for production name |

---

## 10. Test results with evidence

| Check | Result | Evidence file / note |
| --- | --- | --- |
| `pnpm exec tsc --noEmit` | **PASS** | EXIT 0 → `docs/phase3-2-tsc.txt` |
| Scoped ESLint `lib/customers/password.ts` | **FAIL** | `docs/phase3-2-eslint-password.txt` (2 hooks false positives) |
| Scoped ESLint broader paths | **FAIL** | `docs/phase3-2-eslint-scoped.txt` same 2 errors |
| `pnpm test:order-notifications` | **PASS** 4/4 | `docs/phase3-2-test-order-notifications.txt` |
| `pnpm test:seo` | **PASS** 9/9 | `docs/phase3-2-test-seo.txt` |
| `pnpm test:collections` | **PASS** 3/3 | `docs/phase3-2-test-collections.txt` |
| `pnpm test:customer-argon2` | **PASS** 2/2 | `docs/phase3-2-test-argon2.txt` |
| `pnpm test:preview-isolation` | **PASS** 2/2 | `docs/phase3-2-test-preview-isolation.txt` |
| `pnpm test:preview-mongo-pool` | **PASS** 3/3 | `docs/phase3-2-test-mongo-pool.txt` |
| `pnpm test:customers` | **NOT VERIFIED** | Hung / AV crash / killed — no reliable result file |
| `pnpm test:payments` | **NOT VERIFIED** | Hung >5m then killed; historically blocked by inactive seed sample |
| `pnpm build` (Next) | **PASS** | `docs/phase3-2-next-build.txt` |
| `pnpm cf:build` | **PASS** | `docs/phase3-2-cf-build.txt` (Windows warn + DO local warn + duplicate maxAge warn) |
| Full `pnpm lint` | **NOT VERIFIED** | Not run (prior OOM risk); scoped lint used instead |
| Preview Worker version | **PASS** | wrangler deployments → `2ca585b1-20e9-414e-9c5c-bd5554338a25` |

---

## 11. Blocking issues

1. **No Cloudflare production Worker configuration/resources in-repo** — only `kashmiriloom-preview`; production KV/D1/DO/self-binding not created.  
2. **Live Razorpay checkout intentionally disabled** — production card capture cannot go live without an approved code+config change.  
3. **Paid signed-in order history unproven** — `KL-BQMBRR66XT5RGTPT` hold expired / no Razorpay order; payment stopped (`docs/phase3-1-customer-history-paid-order-report.md`).  
4. **R2 not enabled** for intended production incremental cache (KV interim only).  
5. **Production env/secrets configuration NOT VERIFIED** from this workstation (Vercel + future CF).  
6. **No documented MongoDB backup/restore procedure** for production.  
7. **`revalidatePath` remains on payment/webhook paths** — historical Cloudflare hang risk alongside tag invalidation.

---

## 12. Non-blocking issues

1. ESLint `react-hooks/rules-of-hooks` on helper `useWorkersArgon2` (rename helper to clear lint).  
2. Privacy policy still describes Resend as reset-only.  
3. OpenNext Windows compatibility warnings.  
4. OpenNext Node middleware experimental warning.  
5. esbuild duplicate `maxAge` key warning in Google cookie clear path.  
6. wrangler `compatibility_date` 2025-10-08 could be refreshed after smoke.  
7. Observability sampling may miss rare errors (ops trade-off).  
8. Seed-DB payments suite fragility (inactive sample product).  
9. No repo CI workflows (process gap, not runtime).  
10. Security headers (CSP/HSTS) not configured.

---

## 13. Production candidate preparation status

| Item | Status |
| --- | --- |
| Candidate architecture written | **PASS** — `docs/phase3-2-cloudflare-production-candidate.md` |
| Candidate wrangler applied / deployed | **FAIL** / not done (correct) |
| Production secrets uploaded | **NOT VERIFIED** / not done |
| DNS / custom domain | **NOT APPLICABLE** — not changed |
| Vercel remains active | **PASS** |

---

## 14. Rollback strategy

1. **Before any CF DNS cutover:** keep the canonical domain on Vercel; treat CF Worker as dark/candidate only.  
2. **If a production CF Worker is later deployed (separate approval):** roll back via Cloudflare Worker version history / `wrangler rollback` to the last known-good version; leave DNS on Vercel until health checks pass.  
3. **If DNS were ever switched (not authorized now):** revert DNS to Vercel targets; CF Worker can remain undeployed or idle.  
4. **Data:** do not “roll back” by writing preview data into production; restore from Atlas backups (once a backup runbook exists).  
5. **Payments:** Razorpay dashboard webhook URL must match the active host; reverting hosts requires webhook endpoint re-pointing.

---

## 15. Explicit list of actions not performed

- Production Cloudflare deploy (`cf:deploy` / wrangler deploy to a production Worker name)  
- DNS, domain, route, or traffic changes  
- Disabling or removing Vercel  
- Production MongoDB writes or catalogue/order/customer/stock mutations  
- Any Razorpay payment (test or live)  
- Any production Resend email  
- Changing live/test Razorpay mode in production  
- Enabling R2 subscription  
- Weakening Argon2 parameters, Cache Components, or PPR  
- Removing Windows OpenNext workarounds  
- Unrelated refactors  

---

## Recommended next authorizations (wait for explicit approval)

1. Renew or recreate **one** unpaid owned staging order + **one** Test Mode Standard Checkout to close paid account-history.  
2. Decide **live Razorpay enablement** design (code change) vs remaining test-only on Vercel.  
3. Provision production CF resources (Worker, KV or R2, D1, DO, Argon2 binding) **without** DNS cutover.  
4. Document Atlas backup/restore and verify production secret checklist in Vercel/CF dashboards (human).  
5. Only after green gates: authorize dark production Worker deploy; later, separately authorize DNS cutover.

**Stopped after audit and candidate preparation. Awaiting explicit authorization before any further production step.**
