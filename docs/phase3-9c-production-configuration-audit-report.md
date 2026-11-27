# Phase 3.9C — Production Configuration Audit

**Date:** 2026-11-19. Read-only. No secret value was read. No file except this report was written. `wrangler deploy --dry-run -c wrangler.production.jsonc` exited with `--dry-run: exiting now` and did not deploy.

**Verdict: NOT READY** for the next testing phase on the deployed Worker.

The local Wrangler file is valid and now declares `EMAIL_FROM`. The deployed Worker is still version `6cd683be-2d53-4cfe-b282-7113f9ea8150` and does not include that variable until a deploy. Secret values were not read, so database name and Razorpay mode are unconfirmed.

---

## 1. Files inspected

- `wrangler.production.jsonc`
- Runtime readers under `lib/` and `app/` (`process.env` and `getCloudflareContext().env`)
- `next.config.ts` for the Cloudinary build-time host
- `docs/phase3-9a-production-runtime-secrets-audit.md` and `docs/phase3-9c-production-configuration-completeness-report.md`
- Cloudflare secret names from `pnpm exec wrangler secret list -c wrangler.production.jsonc`
- Latest deployment from `wrangler deployments list`

---

## 2. Runtime inventory

Required on the Worker unless noted.

| Name | Consumer | Required |
| --- | --- | --- |
| `MONGODB_URI` | `lib/mongodb.ts` | Yes. Empty path selects database `kashmiriloom` |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `lib/rate-limit/shared.ts` | Yes. Missing config fails closed |
| `RESEND_API_KEY` | `lib/customers/resend.ts`, `lib/orders/order-mailer.ts` | Yes to send |
| `EMAIL_FROM` | `lib/customers/config.ts` | Yes to send. Length 6–200, one line |
| `APP_URL` | `readAppUrl` | Yes for reset links and Google |
| `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | `lib/payments/config.ts` | Yes for test checkout |
| `RAZORPAY_WEBHOOK_SECRET` | `readWebhookSecret` | Yes for webhooks |
| `ADMIN_SESSION_SECRET` | `lib/auth/cookie.ts` | Yes for admin. At least 32 characters. Login uses the Mongo `Admin` hash, not env email/password |
| `ARGON2_SERVICE_SECRET` | `lib/customers/password-argon2-workers.ts` and the hasher | Yes |
| `ARGON2_HASHER` | same caller | Binding, not a string |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `readGoogleConfig` | Optional. Both plus `APP_URL` or Google stays off |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | `lib/cloudinary.ts`, `lib/products/images.ts` | Optional at runtime. Cloud name is also build-time |
| `NEXTJS_ENV` | OpenNext | Set to `production` in the local file |
| `OPEN_NEXT_ORIGIN`, `NODE_ENV` | password path, cookies, client IP | Set by the platform |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | `scripts/bootstrap-admin.ts` only | Not used by a request |
| Rate-limit overrides, `PREVIEW_*`, `VERCEL` | policy and preview diagnostics | Optional. Preview flags must stay unset |

There is no `NEXT_PUBLIC_*` variable.

---

## 3. Coverage

| Name | Local `wrangler.production.jsonc` | Deployed secret name | Value checked |
| --- | --- | --- | --- |
| `NEXTJS_ENV` | var `production` | Not a secret. Present on the last script upload | Local value verified. Live value not re-read |
| `EMAIL_FROM` | var `support@kashmiriloom.com` | **Not deployed** | Local value verified. Live Worker does not have it yet |
| `MONGODB_URI` | — | Present | **Unverified.** Database name not read |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | — | Both present | **Unverified** |
| `RESEND_API_KEY` | — | Present | **Unverified** |
| `APP_URL` | — | Present | **Unverified** |
| `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | — | All present | **Unverified** that mode is `test` and the id is `rzp_test_` |
| `RAZORPAY_WEBHOOK_SECRET` | — | Present | Name only. This was missing in the earlier completeness pass |
| `ADMIN_SESSION_SECRET` | — | Present | Length **unverified** |
| `ARGON2_SERVICE_SECRET` | Binding target `kashmiriloom-argon2` | Present on this Worker | Value match with the hasher **unverified** in this pass |
| Google pair | — | Both present | **Unverified** |
| Cloudinary trio | — | All present | Runtime names only |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | — | Present | Not required by the Worker |

Dry-run bindings: KV `5b589316e16948a5bf799c569671a6c5`, D1 `kashmiriloom-tag-cache` `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29`, Durable Object `DOQueueHandler`, `WORKER_SELF_REFERENCE` → `kashmiriloom`, `ARGON2_HASHER` → `kashmiriloom-argon2`, `NEXTJS_ENV=production`, `EMAIL_FROM=support@kashmiriloom.com`. `workers_dev` is false. No routes are in the file.

---

## 4. Bindings

The dry-run matches the intended production resources and does not use the preview KV or D1 ids. Migration tag `v1` with `new_sqlite_classes: ["DOQueueHandler"]` is still declared. The live version `6cd683be-…` is a secret update (`Updated secret: MONGODB_URI`), so its script and bindings are the previous upload, not this local `EMAIL_FROM` edit.

---

## 5. Missing on the deployed Worker

`EMAIL_FROM` is the required runtime variable that is not on version `6cd683be-…`. It exists only in the local `vars` object. Mail stays off until that file is deployed.

No other required name is absent from the secret list.

---

## 6. Unnecessary secrets

These do not need to be secrets:

| Name | Why |
| --- | --- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Bootstrap script only. Not read on a request. A password stored on the Worker is extra exposure |
| `APP_URL`, `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `GOOGLE_CLIENT_ID`, `CLOUDINARY_CLOUD_NAME`, `UPSTASH_REDIS_REST_URL` | Non-secrets. Storing them as secrets is harmless and avoids a deploy, except `EMAIL_FROM`, which is correctly a var locally |

`EMAIL_FROM` is not stored as a secret. That matches the code: it is a sender identity, not a credential.

---

## 7. Build time versus runtime

`CLOUDINARY_CLOUD_NAME` in `next.config.ts` fills `images.remotePatterns` only at build. The secret on the Worker updates runtime URL checks and uploads. It does not change the uploaded image allow-list. Local images do not need Cloudinary. Optimized `next/image` URLs for `res.cloudinary.com` need a build that saw the cloud name, then a deploy. Whether bundle `6cd683be-…` contains that host was not re-opened in this pass. The earlier local `.open-next` tree had no such pattern.

Razorpay live mode is still rejected in `readTestCheckoutConfig` when the mode is not `test` or the key id starts with `rzp_live_`. The stored mode was not read, so this audit cannot say the dashboard value is `test`. The code path remains the block.

---

## 8. Risks

| Risk | Level |
| --- | --- |
| Deployed Worker has no `EMAIL_FROM` | **Blocker** for mail tests |
| `MONGODB_URI` database name and Atlas allow-list unread | **Blocker** for a catalogue test until a private read |
| Razorpay mode and key prefix unread | Test checkout can still return `unconfigured` or `live-blocked` |
| Argon2 secret match and the main isolate’s binding call | Not re-tested here |
| `ADMIN_PASSWORD` on the Worker | Low. Unused at runtime |
| Local file versus live version | Next deploy of `wrangler.production.jsonc` is what publishes `EMAIL_FROM`. This audit did not deploy |

---

## 9. Verdict

**NOT READY.** Required names other than `EMAIL_FROM` are present as secrets, and the local Wrangler file is valid, but the running version does not yet have `EMAIL_FROM`. Secret values and the main isolate were not verified. Do not start the next testing phase until `EMAIL_FROM` is on the deployed Worker and a private read confirms the Mongo database name and Razorpay test mode without printing those values.
