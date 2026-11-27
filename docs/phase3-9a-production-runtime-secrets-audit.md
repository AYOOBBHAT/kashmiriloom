# Phase 3.9A — Production Runtime Secrets and Dependencies Audit

**Date:** 2026-11-17. **Read-only.** No secret was read, printed, generated, or written. No deploy.

**Configuration is not complete.** Vercel is still the only host that can run the store. Worker `kashmiriloom` version `42783eb4-5b99-4560-8392-cff24d6bedb0` has one application secret, `ARGON2_SERVICE_SECRET`.

---

## A. Executive summary

`wrangler secret list -c wrangler.production.jsonc` returns only `ARGON2_SERVICE_SECRET`. `wrangler.production.jsonc` `vars` contain only `NEXTJS_ENV=production`.

Catalogue, customer login, admin login, checkout, webhooks, and mail all fail closed until their variables exist on this Worker. Adding those secrets does not require an application rebuild, except Cloudinary hosts baked into `next/image` at build time. Live Razorpay remains blocked in code. No source change is required to configure the missing names. Cutover is still blocked.

---

## B. Environment-variable inventory

Consumers are the runtime modules under `lib/` and `app/`. There are **no** `NEXT_PUBLIC_*` variables. Customer sessions do not use an environment secret. Password reset does not use a separate signing secret.

| Name | Need | Kind | Consumer | Feature | When | Worker | On `kashmiriloom` now | If missing |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `MONGODB_URI` | Required | Secret | `lib/mongodb.ts` | Catalogue, accounts, orders, admin | Runtime | Main | **Missing** | Throws before any query. Database name defaults to `kashmiriloom` only when the URI has no path |
| `ADMIN_SESSION_SECRET` | Required for admin | Secret | `lib/auth/cookie.ts` | Admin iron-session | Runtime | Main | **Missing** | `null` if shorter than 32 characters. Admin sign-in stays unconfigured |
| `ARGON2_SERVICE_SECRET` | Required on Workers | Secret | `lib/customers/password-argon2-workers.ts`; hasher `worker.mjs` | Customer password hash and verify | Runtime | Main and `kashmiriloom-argon2` | **Configured** on both (name only) | Caller throws if shorter than 32. Hasher returns empty 404 |
| `ARGON2_HASHER` | Required on Workers | Service binding | same caller | Same | Runtime | Main | **Bound** to `kashmiriloom-argon2` | Caller throws. Not used on Vercel |
| `UPSTASH_REDIS_REST_URL` | Required | Non-secret | `lib/rate-limit/shared.ts` | Auth, checkout, payment limits | Runtime | Main | **Missing** | `readUpstashConfig` returns null. Limits fail closed |
| `UPSTASH_REDIS_REST_TOKEN` | Required | Secret | same | Same | Runtime | Main | **Missing** | Same |
| `RATE_LIMIT_KEY_PREFIX` | Optional | Non-secret | same | Key namespace | Runtime | Main | **Unset** (code uses `kl:`) | Safe. Must not be `kl-preview:` |
| `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_MS` | Optional | Non-secret | `lib/rate-limit/policy.ts` | Auth limit | Runtime | Main | **Unset** | Defaults 5 attempts / 15 minutes |
| `ORDER_RATE_LIMIT_MAX` / `ORDER_RATE_LIMIT_WINDOW_MS` | Optional | Non-secret | same | Checkout submit | Runtime | Main | **Unset** | Defaults 10 / 15 minutes |
| `PAYMENT_RATE_LIMIT_MAX` / `PAYMENT_RATE_LIMIT_WINDOW_MS` | Optional | Non-secret | same | Prepare and confirm | Runtime | Main | **Unset** | Defaults 20 / 15 minutes |
| `RESEND_API_KEY` | Required for mail | Secret | `lib/customers/resend.ts`, `lib/orders/order-mailer.ts` | Reset mail, paid-order mail | Runtime | Main | **Missing** | Client is null when shorter than 8 characters. No send |
| `EMAIL_FROM` | Required for mail | Non-secret | `lib/customers/config.ts` | From address | Runtime | Main | **Missing** | `null` unless length 6–200 and one line |
| `APP_URL` | Required for links and Google | Non-secret | `readAppUrl` | Reset links, OAuth origin | Runtime | Main | **Missing** | `null` unless https, or http on localhost only. Origin only |
| `GOOGLE_CLIENT_ID` | Optional | Non-secret | `readGoogleConfig` | Google sign-in | Runtime | Main | **Missing** | OAuth disabled. Password login does not need it |
| `GOOGLE_CLIENT_SECRET` | Optional | Secret | same | Same | Runtime | Main | **Missing** | Same. Redirect is `{APP_URL}/auth/callback/google` |
| `RAZORPAY_MODE` | Required for pay | Non-secret | `lib/payments/config.ts` | Checkout and webhook | Runtime | Main | **Missing** (code default `test`) | Checkout still needs a test key. `live` is rejected |
| `RAZORPAY_KEY_ID` | Required for pay | Semi-public | same | Standard Checkout | Runtime | Main | **Missing** | Checkout unconfigured unless it starts with `rzp_test_` |
| `RAZORPAY_KEY_SECRET` | Required for pay | Secret | same | Order create and signature | Runtime | Main | **Missing** | Unconfigured if shorter than 8 or a placeholder |
| `RAZORPAY_WEBHOOK_SECRET` | Required for webhooks | Secret | `readWebhookSecret` | HMAC on the raw body | Runtime | Main | **Missing** | Webhook ignored when shorter than 8 |
| `CLOUDINARY_CLOUD_NAME` | Optional | Non-secret | `lib/cloudinary.ts`, `lib/products/images.ts`, `next.config.ts` | Uploads and `next/image` hosts | **Build and runtime** | Main | **Missing** | Uploads off. Image remotePatterns empty if unset at build |
| `CLOUDINARY_API_KEY` | Optional | Sensitive | `lib/cloudinary.ts` | Signed upload | Runtime | Main | **Missing** | Uploads off. Not `NEXT_PUBLIC_` |
| `CLOUDINARY_API_SECRET` | Optional | Secret | same | Same | Runtime | Main | **Missing** | Uploads off |
| `NEXTJS_ENV` | Recommended | Non-secret | OpenNext | Runtime mode | Runtime | Main | **Configured** as var `production` | — |
| `OPEN_NEXT_ORIGIN` | Platform | Non-secret | `password.ts`, `lib/auth/rate-limit.ts` | Selects Workers Argon2 and `cf-connecting-ip` | Runtime | Set by OpenNext | Expected on the Worker | If absent, Node hashing and no CF IP |
| `NODE_ENV` | Platform | Non-secret | cookie helpers | `secure` cookies | Runtime | Workers | Expected `production` | Cookies may be insecure if it is not |
| `PREVIEW_STAGING_GUARD` | Preview only | Non-secret | `lib/mongodb.ts`, preview routes | Refuses database name `kashmiriloom` | Runtime | **Omit** | Absent | Correct for production |
| `PREVIEW_AUTH_TIMING`, `PREVIEW_CATALOGUE_DIAG`, `PREVIEW_MONGO_DIAG`, `PREVIEW_TRUST_CF_CONNECTING_IP`, `PHASE2F_INVALIDATION_MODE` | Preview only | Non-secret | diag modules and preview routes | Diagnostics | Runtime | **Omit** | Absent | Off unless set to `1` |
| `VERCEL` | Vercel only | Non-secret | `lib/auth/rate-limit.ts` | Uses `x-vercel-forwarded-for` when `1` | Runtime | **Omit** | Absent | Correct. Workers use `OPEN_NEXT_ORIGIN` instead |
| `ALLOW_WORKER_IMAGE_MEASURE` | Optional | Non-secret | catalogue image measure | Opt-in probe | Runtime | Main | Unset | Measure stays off on Workers |

Pool options are code, not environment: `maxPoolSize: 2`, `serverSelectionTimeoutMS: 5000` in `lib/mongodb.ts`.

---

## C. Cloudflare configuration status

Confirmed 2026-11-17 with Wrangler 4.159.0. Values were not requested.

| Item | Status |
| --- | --- |
| Worker version `42783eb4-5b99-4560-8392-cff24d6bedb0` | **Configured** (latest deployment) |
| `workers_dev: false`, no routes in `wrangler.production.jsonc` | **Configured** in the file used for that deploy. Dashboard edits after deploy were not re-listed |
| `ARGON2_SERVICE_SECRET` on `kashmiriloom` | **Configured** |
| `ARGON2_SERVICE_SECRET` on `kashmiriloom-argon2` (`f3c6cec6-…`) | **Configured** |
| `ARGON2_HASHER` → `kashmiriloom-argon2` | **Configured** |
| `WORKER_SELF_REFERENCE` → `kashmiriloom` | **Configured** |
| KV `5b589316e16948a5bf799c569671a6c5` | **Configured** |
| D1 `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` | **Configured** |
| DO `NEXT_CACHE_DO_QUEUE` / `DOQueueHandler` / migration `v1` | **Configured** in the deploy config |
| `NEXTJS_ENV=production` | **Configured** as a var |
| `MONGODB_URI`, admin session, Upstash, Resend, email from, `APP_URL`, Razorpay trio, Google, Cloudinary | **Missing** |
| Preview ids and `PREVIEW_STAGING_GUARD` | **Not present** on this Worker |

`secret put` of a new name creates a new secret-change version. It does not rebuild OpenNext and does not by itself attach a route.

---

## D. Feature dependency matrix

| Feature | Required on the Worker | Fails closed without |
| --- | --- | --- |
| Homepage, shop, product, collections | `MONGODB_URI` | Catalogue error. No database write |
| Product photos already stored as URLs | None, if the browser loads Cloudinary or local URLs directly | `next/image` optimization needs `CLOUDINARY_CLOUD_NAME` at **build** |
| New Cloudinary uploads | Cloud name, API key, API secret | Upload helper stays off |
| Customer register and login | Mongo, `ARGON2_HASHER`, `ARGON2_SERVICE_SECRET`, Upstash | Hash throws, or limits refuse, or Mongo throws |
| Customer session and order history | Mongo, cookie `NODE_ENV` | No separate session secret |
| Logout | Cookie only | Does not need a new secret |
| Password reset | Mongo, Upstash, `APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM` | No mail if Resend or from-address is missing |
| Google sign-in | `APP_URL`, client id, client secret | Feature hidden when `readGoogleConfig` returns null |
| Admin login | Mongo, `ADMIN_SESSION_SECRET`, Upstash | Unconfigured or refused |
| Checkout pricing and stock hold | Mongo, Upstash | Order create refuses when the limit store is down |
| Razorpay test checkout | Mongo, test key id, key secret, `RAZORPAY_MODE=test` | `unconfigured` or `live-blocked` |
| Razorpay webhook | Mongo, webhook secret | Unsigned or short secret is dropped |
| Paid-order email | Mongo, Resend, `EMAIL_FROM`, `APP_URL` | Outbox stays unsent. No message is sent from this audit |
| Cache freshness | KV, D1, DO queue, `WORKER_SELF_REFERENCE` | Bindings exist. Runtime not invoked |

---

## E. Security findings

| Check | Result |
| --- | --- |
| Hardcoded production secrets in app source | None found |
| `NEXT_PUBLIC_` secrets | None |
| `.env*` and `.dev.vars` gitignored | Yes, except the example files |
| Production `vars` | Only `NEXTJS_ENV`. No secret in the file |
| Preview isolation | Production file has no preview KV, D1, guard, or probe hasher |
| Razorpay live keys | Still rejected by `readTestCheckoutConfig` |
| Argon2id parameters | Unchanged: m=19456, t=2, p=1, 32-byte hash |
| Cache Components / PPR | `cacheComponents: true` in `next.config.ts` |
| Missing config | Mongo throws a redacted error. Limits return `unavailable`. Mail and Google stay off. Hasher 404s on a bad key |
| Secret rollback | Cloudflare will not return a secret. A bad value can be replaced only if the operator still has the previous value |
| `pnpm cf:deploy` | Still deploys **preview** `wrangler.jsonc` |

---

## F. Configuration execution plan (do not run)

The Worker already exists. Do not answer “yes” if `secret put` offers to create it. Paste values on the hidden prompt or a stdin pipe. Never pass them as arguments.

Order:

1. Confirm `pnpm exec wrangler deployments list -c wrangler.production.jsonc` still shows this Worker.
2. `pnpm exec wrangler secret put MONGODB_URI -c wrangler.production.jsonc` — URI path database `kashmiriloom`, not `kashmiriloom-preview`.
3. `pnpm exec wrangler secret put ADMIN_SESSION_SECRET -c wrangler.production.jsonc` — at least 32 characters, different from preview.
4. `pnpm exec wrangler secret put UPSTASH_REDIS_REST_URL -c wrangler.production.jsonc`
5. `pnpm exec wrangler secret put UPSTASH_REDIS_REST_TOKEN -c wrangler.production.jsonc`
6. `pnpm exec wrangler secret put APP_URL -c wrangler.production.jsonc` — canonical `https` origin, not the preview workers.dev host.
7. `pnpm exec wrangler secret put EMAIL_FROM -c wrangler.production.jsonc`
8. `pnpm exec wrangler secret put RESEND_API_KEY -c wrangler.production.jsonc`
9. `pnpm exec wrangler secret put RAZORPAY_MODE -c wrangler.production.jsonc` — `test` until live checkout is implemented.
10. `pnpm exec wrangler secret put RAZORPAY_KEY_ID -c wrangler.production.jsonc` — `rzp_test_…` while mode is test.
11. `pnpm exec wrangler secret put RAZORPAY_KEY_SECRET -c wrangler.production.jsonc`
12. `pnpm exec wrangler secret put RAZORPAY_WEBHOOK_SECRET -c wrangler.production.jsonc`
13. Leave `ARGON2_SERVICE_SECRET` as it is. Do not generate a second value.
14. Optional, only if those features are in scope: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.

Non-secret names may instead be `vars` in `wrangler.production.jsonc`. That requires `pnpm exec wrangler deploy -c wrangler.production.jsonc`, which publishes the current OpenNext bundle again. `secret put` avoids that rebuild.

`CLOUDINARY_CLOUD_NAME` inside `next.config.ts` is read when OpenNext is built. A later secret does not refill `images.remotePatterns` if the build saw an empty name. Direct image URLs still work. Optimized `next/image` for Cloudinary needs a rebuild with the name present, then a deploy. That deploy is a separate authorization.

Secrets alone do not make the public site Cloudflare. There is still no route, the main isolate has not been called, and live card payments stay blocked in code.

Rollback of a wrong secret is another `secret put` of the retained previous value. DNS is unchanged, so Vercel keeps serving. Do not delete the Worker. Do not remove Durable Object migration `v1`.

---

## G. Verification plan (after a future authorization)

Do not send mail, create payments, or print values.

| Dependency | Check |
| --- | --- |
| Names | `wrangler secret list -c wrangler.production.jsonc` shows each name and not the value |
| Mongo | One read-only catalogue query from a private invocation. Confirm the database name is `kashmiriloom` without printing the URI |
| Upstash | One auth or checkout attempt under the limit returns a normal response, not “unavailable” |
| Argon2 | Already proven on the hasher. Still need one hash through the **main** isolate |
| Resend | One message to a test mailbox, then stop |
| Razorpay | Confirm mode is test and the key id prefix is `rzp_test_`. Do not create an order in this audit |
| Google | Confirm `readGoogleConfig` would be non-null only after `APP_URL` and both client fields exist. Do not complete a login |
| Public exposure | `workers.dev` stays 404 and no route is added |

---

## H. Remaining blockers

1. All required secrets in the table except `ARGON2_SERVICE_SECRET` are missing on `kashmiriloom`.
2. The deployed main isolate has never been invoked, including its own `ARGON2_HASHER` call.
3. No production hostname. Vercel still serves the shop.
4. Live Razorpay cannot be turned on by configuration alone.
5. Atlas network access, indexes, and backups were not verified.
6. Cloudinary `next/image` hosts depend on the build environment, which was not recorded for version `42783eb4-…`.

---

## Stop

No secret was configured. Phase 3.9B was not started.
