# Phase 3.10 — Private Cloudflare Runtime Testing

**Date:** 2026-11-19. No deploy, DNS change, route, `workers_dev` change, Vercel change, payment, email, or production data write was made. Secret values were not read. Cache Components and partial prefetching were not changed (`next.config.ts` still has `cacheComponents: true` and `partialPrefetching: true`).

**Verdict: NOT READY.** The Worker that receives traffic cannot be called privately, and that active version is missing `EMAIL_FROM` and `RAZORPAY_WEBHOOK_SECRET`. A newer version contains those names and is not deployed.

Provider confirmation that credentials were checked outside this session is recorded as attestation. It is not a pass for the deployed isolate.

---

## 1. What was inspected

- `wrangler.production.jsonc`
- `docs/phase3-8-cloudflare-production-readiness-report.md`
- `docs/phase3-9c-production-configuration-audit-report.md`
- `docs/phase3-7b-4-argon2-integration-verification-report.md` and `docs/phase3-7b-5-private-argon2-test-preparation.md`
- Runtime readers in `lib/mongodb.ts`, `lib/payments/config.ts`, `lib/payments/signature.ts`, `lib/payments/service.ts`, `lib/customers/resend.ts`, `lib/customers/sessions.ts`, `lib/customers/password-argon2-workers.ts`, `lib/rate-limit/shared.ts`, `lib/products/images.ts`, `lib/auth/credentials.ts`
- `app/api/preview/argon2-probe/route.ts` and `app/api/razorpay/webhook/route.ts`
- `pnpm exec wrangler deployments status` and `deployments list -c wrangler.production.jsonc`
- `pnpm exec wrangler versions list` and `versions view` for the active version and the newest version. Plain-text values were kept only for `NEXTJS_ENV` and `EMAIL_FROM`. Every other binding value was discarded.
- `pnpm exec wrangler secret list` names and types only
- HTTP status only for `https://kashmiriloom.kashmiriloom.workers.dev/` and `https://kashmiriloom-argon2.kashmiriloom.workers.dev/hash`
- A local synthetic check of `readTestCheckoutConfig`, `readWebhookSecret`, `webhookSignature`, and `signaturesMatch`. The secret in that process was the literal `synthetic-webhook-secret`, not a Cloudflare secret.
- `wrangler tail kashmiriloom --status error` for about 35 seconds, then stopped. It printed no events.

---

## 2. Deployed version

| Fact | Evidence |
| --- | --- |
| Traffic is 100% on `6cd683be-2d53-4cfe-b282-7113f9ea8150` | `deployments status`. Created 2026-11-17T13:27:01.770Z. Message: `Updated secret: MONGODB_URI` |
| `NEXTJS_ENV` on that version is `production` | Version bindings, type `plain_text` |
| Bindings on that version | KV `5b589316e16948a5bf799c569671a6c5`, D1 `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29`, Durable Object namespace `fe0a413507c24ccbabe961530b9e7b3f` (`NEXT_CACHE_DO_QUEUE`), `ARGON2_HASHER` → `kashmiriloom-argon2`, `WORKER_SELF_REFERENCE` → `kashmiriloom` |
| `EMAIL_FROM` is absent from the active version | Not in its binding list |
| `RAZORPAY_WEBHOOK_SECRET` is absent from the active version | Not in its binding list |
| `PREVIEW_STAGING_GUARD` is absent | Not in the active or newest binding list |
| Public workers.dev hostname | HTTP 404 for the main Worker and the hasher. No route was added |
| Newest version is not in the deployment list | `7a02b4af-0050-439d-bf14-d9aed975d2be`, 2026-11-19T07:37:22.275Z, message `Updated secret: RAZORPAY_KEY_SECRET` |

Versions uploaded after the active deployment, none of which appear in `deployments list`:

| Version | Created (UTC) | Message |
| --- | --- | --- |
| `3bed2f2c-383d-414f-8b2d-5f9fe8b4b83f` | 2026-11-19T06:45:55Z | Add variable: `EMAIL_FROM` |
| `f03dacd7-3b61-493b-adad-d5d83c00c5c9` | 2026-11-19T06:50:24Z | Add variable: `RAZORPAY_WEBHOOK_SECRET` |
| `8e41b074-b6ee-42e7-a74b-ac207c4afbc7` | 2026-11-19T06:52:34Z | Deleted variable binding `RAZORPAY_WEBHOOK_SECRET` |
| `f385b74d-e5ea-482f-91dd-f9517bc6c3f3` | 2026-11-19T06:57:50Z | Add variable: `RAZORPAY_WEBHOOK_SECRET` |
| `18efb057-0170-4b94-b3f3-1fb6c13fb0c9` | 2026-11-19T06:58:59Z | Updated secret: `RAZORPAY_WEBHOOK_SECRET` |
| `5dfe521f-011c-457b-aa59-6b0c8edd6905` | 2026-11-19T07:36:34Z | Updated secret: `RAZORPAY_KEY_ID` |
| `7a02b4af-0050-439d-bf14-d9aed975d2be` | 2026-11-19T07:37:22Z | Updated secret: `RAZORPAY_KEY_SECRET` |

On `7a02b4af-…`, `EMAIL_FROM` is plain text `support@kashmiriloom.com`, `NEXTJS_ENV` is `production`, and `RAZORPAY_WEBHOOK_SECRET` is `secret_text`. The same service, KV, D1, and Durable Object bindings are present. That version has no traffic.

`wrangler secret list` includes `RAZORPAY_WEBHOOK_SECRET` and the other 17 secret names. That list matches the newest version, not the version at 100%. Treating the secret list as the running configuration would be wrong.

Local `wrangler.production.jsonc` also has `EMAIL_FROM=support@kashmiriloom.com` and `NEXTJS_ENV=production`. It has not been deployed in this phase. A local file edit does not change version `6cd683be-…`.

---

## 3. Test results

| # | Test | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Deployed version and configuration | **FAIL** | Identity of the active version is known, bindings match the production resources, and both workers.dev hostnames return 404. The running version does not contain `EMAIL_FROM` or `RAZORPAY_WEBHOOK_SECRET`. Those names exist only on undeployed versions |
| 2 | MongoDB, read-only | **BLOCKED** | No private request path. A connection from this machine would prove the developer IP, not the Worker, and would require loading `MONGODB_URI`. Database name remains unread. User attestation is not a Worker result |
| 3 | Argon2 integration and hash compatibility | **BLOCKED** | Active version has binding `ARGON2_HASHER` → `kashmiriloom-argon2` and secret name `ARGON2_SERVICE_SECRET`. The main isolate still cannot be called. `/api/preview/argon2-probe` stays 404 unless `PREVIEW_STAGING_GUARD=1`, which is correctly absent. The earlier hasher harness was not repeated; it never called `kashmiriloom` |
| 4 | Customer and admin authentication | **BLOCKED** | Customer login writes a `CustomerSession` document. Admin login reads `Admin` and increments the Upstash counter before the password check. Either path needs a private invocation and explicit approval. No account was used |
| 5 | Upstash and rate limiter | **BLOCKED** | Secret names `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are on the active version. `consumeLimit` writes counters under prefix `kl:`. No counter was incremented. Values and a live PING were not tested |
| 6 | Resend | **BLOCKED** | `RESEND_API_KEY` is on the active version. `EMAIL_FROM` is not, so `readEmailFrom()` on the running Worker is empty and `createResendMailer` throws before send. No Resend API call was made and no message was sent. Domain status was not read |
| 7 | Cloudinary and image URLs | **NOT TESTED** | The three Cloudinary secret names are on the active version. The cloud name was not read, so the runtime allow-list could not be evaluated. The local `.open-next` tree contains no `res.cloudinary.com` host. That tree was not proven to be the uploaded script. Local `/images/...` URLs do not need Cloudinary |
| 8 | Razorpay test mode and webhook signatures | **BLOCKED** on the Worker. Local function check **PASS** | Deployed `RAZORPAY_MODE`, key id, and key secret were not read. The active version has no webhook secret, so `readWebhookSecret()` returns null and `receiveWebhook` returns 503 before any payment write. Posting a payload would need a public route and, with a valid production signature, can write order and webhook rows. That was not done |
| 9 | Catalogue reads and cache | **BLOCKED** | No request reached the Worker. The workers.dev 404 is the unpublished hostname, not a catalogue response. KV, D1, and the Durable Object were not read or written |
| 10 | Logs and runtime errors | **NOT TESTED** | `wrangler tail --status error` produced no lines in about 35 seconds and was then stopped. No request was sent, so silence does not show a healthy isolate. Dashboard log history was not opened |

### Local Razorpay function check

This used synthetic values in a local Node process. It did not call Razorpay and did not load the Worker.

| Case | Result |
| --- | --- |
| Mode `live` with a test-shaped key id | `live-blocked` |
| Mode `test` with a key id starting `rzp_live_` | `live-blocked` |
| Mode `test`, key id starting `rzp_test_`, secret length at least 8 | accepted by `readTestCheckoutConfig` |
| HMAC of a synthetic body, matching digest | `signaturesMatch` true |
| Same digest with the first hex character changed | false |
| Empty signature | false |
| Webhook secret length at least 8 and mode `test` | `readWebhookSecret` returns the synthetic secret |

A matching signature on the deployed route would continue into `connectToDatabase()` and may call Razorpay and write `WebhookEvent` or an order. That is why the deployed webhook was not invoked.

---

## 4. Limitations

- There is still no hostname, service-binding caller, or other private invocation for `kashmiriloom`. `wrangler dev --remote` against `wrangler.production.jsonc` was not used. It would upload a preview and could read or write production KV, D1, Durable Object storage, and MongoDB.
- Secret values, Atlas network access, Resend domain state, Upstash latency, and Razorpay mode remain unverified on the isolate.
- `wrangler secret list` must not be read as the running deployment while newer versions are undeployed.
- The historical Argon2 harness result is not evidence for this phase.

---

## 5. Blockers

1. Active version `6cd683be-…` has no `EMAIL_FROM` and no `RAZORPAY_WEBHOOK_SECRET`. Mail and webhook handling on the running Worker fail closed.
2. Version `7a02b4af-…` has those settings and has zero traffic. Putting it into service is a deployment. It was not done.
3. Mongo, Argon2-through-the-app, auth, Upstash, catalogue, and cache cannot be exercised until a private invocation exists that does not enable `workers_dev` or attach DNS.
4. Customer login and a valid webhook are production writes. They need a separate approval even after a private path exists.
5. Cloudinary `next/image` allow-listing still depends on the cloud name having been present when the script was built. The name on the Worker does not change the uploaded bundle.

---

## 6. Approval required before any further test

Do not promote `7a02b4af-…`, deploy `wrangler.production.jsonc`, add a route, or enable `workers.dev` without an explicit decision.

A later private test also needs an approved invocation method, and separate approval before any customer-session write, rate-limit increment, email send, or payment webhook that can settle an order.

No subsequent phase was started.
