# Phase 3.8 — Cloudflare Production Readiness Audit

**Date:** 2026-11-17. **Mode:** read-only. No Worker, secret, DNS, data, payment, or email change was made.

**Verdict: NOT READY FOR CUTOVER**

Vercel is still the only host that can serve the store. The private Worker `kashmiriloom` is deployed and not publicly reachable. It has the cache bindings and the Argon2 service binding, and only one secret: `ARGON2_SERVICE_SECRET`. MongoDB, Razorpay, Resend, Upstash, admin session, Cloudinary, Google, `APP_URL`, and `EMAIL_FROM` are not configured on that Worker. Checkout is hard-blocked for live Razorpay keys. The deployed main isolate has never been invoked.

---

## A. Architecture

| Piece | Evidence | Status |
| --- | --- | --- |
| Next.js 16.4.2 App Router, React 19.3.0, TypeScript | `package.json` | Present |
| Tailwind CSS v4 | `package.json` `tailwindcss` ^4, `@tailwindcss/turbopack` | Present |
| MongoDB Atlas / Mongoose 9.11.2 | `lib/mongodb.ts`, `MONGODB_URI` | Code only on the Worker |
| Cloudinary | `lib/cloudinary.ts`, `next.config.ts` `remotePatterns` | Optional; not configured on the Worker |
| Razorpay 2.9.8 | `lib/payments/config.ts` | Test checkout only; live keys are rejected |
| Resend 6.34.1 | `lib/customers/resend.ts`, `lib/orders/order-mailer.ts` | Not configured on the Worker |
| Upstash Redis 1.39.0 | `lib/rate-limit/shared.ts` | Fail-closed when missing |
| OpenNext Cloudflare 1.20.15, Wrangler 4.159.0 | `package.json` | Used for the private deploy |
| KV `NEXT_INC_CACHE_KV` | `5b589316e16948a5bf799c569671a6c5` | Production id, not the preview id |
| D1 `NEXT_TAG_CACHE_D1` | `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` | Production database |
| Durable Object `DOQueueHandler` | migration `v1`, `new_sqlite_classes` | Declared; applied by the first production deploy. Namespace id was not re-read |
| Argon2 Worker | `kashmiriloom-argon2` @ `f3c6cec6-76ab-441a-9577-9eb9c2d124c1` | Deployed. Parameters unchanged: Argon2id v=19, m=19456, t=2, p=1, 32-byte hash |
| Cache Components and PPR | `next.config.ts` `cacheComponents: true` | Still enabled. `maxPostponedStateSize` is 25mb so Workers zlib can parse postponed state. Not a disablement |

`open-next.config.ts` uses KV incremental cache, D1 tag cache, and the Durable Object queue. Cache interception is off so PPR can stream. R2 is commented out because this account previously returned API error 10042. Preview KV `c79badc1…` and preview D1 `f8c060d8…` are not in `wrangler.production.jsonc`.

Customer passwords on Workers go through `ARGON2_HASHER`. Node and Vercel keep `hash-wasm` when `OPEN_NEXT_ORIGIN` is unset (`lib/customers/password.ts`).

---

## B. Scorecard

| Component | Status | Why |
| --- | --- | --- |
| Private Worker deploy, no public route | **PASS** | Current version `42783eb4-5b99-4560-8392-cff24d6bedb0` (secret change 2026-11-16T16:24:54Z). Local config has `workers_dev: false` and no `routes`. Earlier public GETs returned 404. Dashboard route edits after that were not re-listed |
| Production KV and D1 bindings | **PASS** | Ids match Phase 3.5 resources. Not the preview ids |
| Durable Object migration v1 | **PASS** | Config declares it. First `wrangler deploy -c wrangler.production.jsonc` is what applies it. Live queue behaviour **NOT TESTED** |
| Argon2 hasher (deployed Worker) | **PASS** | Phase 3.7B.4 later run: 8/8. Private binding from a temporary caller, not from `kashmiriloom` |
| Main Worker calling `ARGON2_HASHER` | **NOT TESTED** | No public route, and `/api/preview/argon2-probe` returns 404 unless `PREVIEW_STAGING_GUARD=1` |
| Main Worker secrets other than Argon2 | **FAIL** | `wrangler secret list -c wrangler.production.jsonc` returned only `ARGON2_SERVICE_SECRET` |
| MongoDB on the deployed Worker | **NOT TESTED** | `MONGODB_URI` is absent, so a connect test was not possible. No writes were attempted |
| Preview / production database isolation in code | **PASS** | `PREVIEW_STAGING_GUARD` is not set on the production config. Preview must use database `kashmiriloom-preview` |
| Atlas indexes, backups, IP allow-list | **NOT TESTED** | Schema indexes exist in Mongoose models. Atlas state was not queried |
| Customer auth, sessions, reset, Google, order history | **NOT TESTED** on Cloudflare | Local customer tests exist. The deployed isolate cannot run them without Mongo, Upstash, Resend, and `APP_URL` |
| Storefront, catalogue, PPR, images | **NOT TESTED** on Cloudflare | Same missing `MONGODB_URI`. Cache Components remain on in source |
| Razorpay | **BLOCKED** for live money | `readTestCheckoutConfig` rejects `RAZORPAY_MODE=live` and `rzp_live_` keys. No payment was created |
| Email | **NOT TESTED** | `RESEND_API_KEY` and `EMAIL_FROM` are not on the Worker. No message was sent |
| Upstash rate limits | **NOT TESTED** remotely | Code fails closed with `unavailable` when Redis is missing. That is the current Worker state |
| R2 | **BLOCKED** | Not bound. Earlier account error 10042. KV is the incremental cache in use |
| DNS / SSL cutover | **NOT TESTED** / not started | No routes in the production config. Vercel remains the public host |
| Logging | **PASS** as configured | Observability on, sample rate 0.05. No production traffic to inspect |

---

## C. Evidence by area

### Worker runtime

`wrangler deployments list -c wrangler.production.jsonc` on 2026-11-17 shows the latest version `42783eb4-5b99-4560-8392-cff24d6bedb0`. The script upload before the secret changes was `b88e1d75-c43b-4b09-9382-a01fd266d08e`.

Local `wrangler.production.jsonc` is the source of that deploy: name `kashmiriloom`, `workers_dev: false`, assets `.open-next/assets`, compat date `2025-10-08`, flags `nodejs_compat` and `global_fetch_strictly_public`, var `NEXTJS_ENV=production` only. Service bindings are `WORKER_SELF_REFERENCE` → `kashmiriloom` and `ARGON2_HASHER` → `kashmiriloom-argon2`.

Deployed-versus-local gap: secret names were read from Cloudflare. Routes were not re-listed from the API in this pass. The earlier public 404s match `workers_dev: false`. A route added in the dashboard after that would not show up in the local file.

`pnpm cf:deploy` still targets preview `wrangler.jsonc`. It must not be used for this Worker.

### Argon2

Phase 3.7B.4 later run of `node ./scripts/argon2-production-worker/run-phase37a-verify.mjs`: 8 passed, 0 failed. Missing and wrong keys returned 404. Private `/hash` and Node-PHC `/verify` returned 200. Oversized and short passwords returned 400. The public hasher URL returned 404. Parameters were Argon2id v=19, m=19456, t=2, p=1, hash length 32. Wrangler showed the secret as `(hidden)`.

That caller was a temporary `wrangler dev --remote` script. It is not the deployed `kashmiriloom` isolate. There is no safe call that proves the main isolate today: it has no hostname, and the only in-app probe is gated by `PREVIEW_STAGING_GUARD`, which production correctly omits. Turning that flag on or adding a route would be a change, so it was not done.

### MongoDB

Required variable: `MONGODB_URI` (`lib/mongodb.ts`). If the path omits a database name, the client uses `kashmiriloom`. Pool settings used for this connection: `maxPoolSize: 2`, `serverSelectionTimeoutMS: 5000`. That pool size is appropriate for short-lived Workers isolates. Preview sets `PREVIEW_STAGING_GUARD=1` and refuses the production database name. Production config does not set that flag.

The Worker does not have `MONGODB_URI`. Connectivity, Atlas IP allow-lists for Cloudflare egress, existing indexes, and backup restore were **NOT TESTED**. Mongoose declares indexes on products, categories, orders, and order notifications; declaration is not proof they exist in Atlas.

### Auth, storefront, payments, email, limits

Registration, login, logout, reset, Google callback, and order history are implemented and covered by local tests (`test:customers` and related files). They were not executed on `kashmiriloom`. Admin cookies use `iron-session` and require `ADMIN_SESSION_SECRET` of at least 32 characters (`lib/auth/cookie.ts`). Customer sessions are hashed tokens in Mongo, not a separate session secret. Cookie `secure` follows `NODE_ENV === "production"`.

Catalogue pages use Cache Components. Stock and catalogue freshness use tag revalidation, not `revalidatePath`, after Phase 3.3. KV/D1 behaviour on this Worker was **NOT TESTED** because no request has been sent to the isolate.

`readTestCheckoutConfig` allows only `RAZORPAY_MODE=test` and `rzp_test_` keys. Webhook HMAC and idempotency exist in the payment code and in `test:payments`. None of that ran against Razorpay or the deployed Worker. Production is intentionally unable to take live payments until that guard is changed under a separate authorization.

Resend sends password-reset and paid-order mail. Both need `RESEND_API_KEY` (length at least 8) and `EMAIL_FROM`. The order mail path records an outbox row keyed by reference and type. Nothing was sent.

`consumeLimit` returns `unavailable` when Upstash is missing or errors. Callers refuse the action. Defaults are 5 auth, 10 checkout, and 20 payment attempts per 15 minutes. `RATE_LIMIT_KEY_PREFIX` is unset on the Worker, so the code prefix would be `kl:` once Redis exists. Preview uses `kl-preview:` and must not be copied.

### DNS and rollback

No `vercel.json` is in the repo. The public site is still the Vercel project; this audit did not query Vercel. Cutover would add a Cloudflare route or custom domain for the canonical host, set `APP_URL` to that origin, point Google and Razorpay webhooks at it, and issue or reuse the zone certificate. DNS TTL is the propagation risk. Rollback is to remove the Worker route and restore the Vercel DNS records. Do not delete the Worker as the rollback. Durable Object migration `v1` cannot be undone by that DNS revert.

### Performance

No new timings were measured. Preview notes from earlier phases (Argon2 on the order of a few hundred milliseconds, and catalogue logs hitting the Workers log cap) are preview observations, not measurements of `42783eb4-…`. Workers CPU time, Mongo cold connect, and PPR on this isolate are **NOT TESTED**.

### Test classes

| Class | Examples | Proves the deployed app? |
| --- | --- | --- |
| Local unit / integration | `test:customers`, `test:payments`, `test:orders`, `test:limits`, `test:seo`, `test:customer-argon2`, `test:preview-isolation` | No |
| Remote supporting Worker | `run-phase37a-verify.mjs` against `kashmiriloom-argon2` | Hasher only |
| Deployed main Worker | None | No |
| Untested on Cloudflare | Atlas, catalogue HTML, login, checkout, webhooks, Resend, Upstash, DO queue, KV/D1 hit rate | — |

---

## D. Risk register

| Issue | Severity | Impact | Remediation |
| --- | --- | --- | --- |
| Worker has no `MONGODB_URI` or other app secrets | **Critical** | Storefront, auth, checkout, and mail cannot run | After authorization, `secret put` each required name on the existing Worker. Do not create a second Worker |
| Live Razorpay is rejected in code | **Critical** for taking real payments | Cutover cannot charge cards | Keep test mode until a reviewed code change allows live keys |
| Main isolate has never called `ARGON2_HASHER` | **High** | A bad binding or secret on `kashmiriloom` would fail customer passwords only after DNS | Add a private invocation that does not enable `workers_dev` |
| Atlas allow-list and backups unknown | **High** | Cloudflare egress can fail server selection; no proven restore | Read-only Atlas check before cutover |
| `pnpm cf:deploy` deploys preview | **High** | Wrong script, preview data plane | Use only `wrangler deploy -c wrangler.production.jsonc` when authorized |
| R2 unavailable; KV is the incremental cache | **Medium** | KV cost and consistency differ from the intended R2 design | Accept KV for cutover or enable R2 later |
| DO migration v1 is permanent | **Medium** | Code rollback cannot drop the class | Leave the migration block in every future deploy |
| `APP_URL` unset | **High** once public | Reset links and Google redirects would be wrong | Set the canonical https origin before DNS |
| No production traffic samples | **Low** until cutover | CPU and log-volume risks seen on preview are unconfirmed here | Watch the first private smoke, then a canary |

---

## E. Roadmap

**Must fix before cutover**

1. Put the production secrets on the existing `kashmiriloom` Worker: `MONGODB_URI` (database name `kashmiriloom`), `ADMIN_SESSION_SECRET`, the same `ARGON2_SERVICE_SECRET` already on the hasher, Upstash URL and token, Resend key, `EMAIL_FROM`, `APP_URL`, and Razorpay test or live values consistent with the code guard. Cloudinary and Google are required only if those features must work on day one.
2. Do not set `PREVIEW_STAGING_GUARD`, preview diagnostics, or `RATE_LIMIT_KEY_PREFIX=kl-preview:`.
3. Decide explicitly that launch is test-payments-only, or change and review the live-key guard first.

**Must test before cutover**

1. Private request to the main isolate: catalogue read, customer login with a non-production test account, Argon2 through that isolate, webhook signature check with a fixture, and one Resend send to a test mailbox.
2. Confirm Atlas accepts Cloudflare egress and that backups exist.
3. Confirm no workers.dev or extra route is attached.

**Recommended**

Keep KV until R2 is subscribed. Keep observability at 0.05 until log volume is understood. Add the production deploy command to docs so `cf:deploy` is not used by mistake.

**After cutover**

Watch Worker CPU, Mongo server-selection errors, DO queue failures, KV/D1 errors, Resend failures, and webhook non-200s. Keep the Vercel project deployed and idle until the first full business day is clean.

---

## F. Cutover checklist (do not run now)

1. Secrets from section E are listed by name on `kashmiriloom` and values were not printed.
2. Private smoke of catalogue, login, and Argon2 passed on the main isolate.
3. `APP_URL` is the canonical https origin.
4. Razorpay webhook URL and Google redirect match that origin.
5. `workers_dev` is still false. One production route or custom domain is added only at this step.
6. DNS moves from Vercel to that route. TTL is lowered beforehand.
7. Vercel project is left in place, not deleted.

## G. Rollback checklist

1. Remove the Worker route or restore the previous DNS records to Vercel.
2. Confirm the public host serves the Vercel deployment and TLS is valid.
3. Leave `kashmiriloom` and `kashmiriloom-argon2` deployed and private.
4. Do not delete Durable Object class `DOQueueHandler` or migration `v1`.
5. Point Razorpay and Google callbacks back at the Vercel origin if they were changed.

---

## Stop

Audit only. Cloudflare is not ready to replace Vercel. Wait for authorization before any secret, route, DNS, or code change.
