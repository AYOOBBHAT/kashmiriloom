# Phase 3.9C — Production Configuration Completeness

**Checked:** 2026-11-17. Values were not read. `.dev.vars` and `.env` were not opened.

**Worker:** `kashmiriloom`  
**Active version:** `6cd683be-2d53-4cfe-b282-7113f9ea8150` (2026-11-17T13:27:01Z, message `Updated secret: MONGODB_URI`)  
**Secret names:** 17, all `secret_text`  
**Plaintext `vars` in `wrangler.production.jsonc`:** `NEXTJS_ENV=production` only

The version is a secret update, not a new script upload. Bindings and the OpenNext bundle were not rebuilt by this version.

---

## Completeness

Name presence is **confirmed**. Values, including whether `RAZORPAY_MODE` is the string `test`, are **unverified** because they were not read.

| Required at runtime | On the Worker |
| --- | --- |
| `MONGODB_URI` | Name present |
| `ADMIN_SESSION_SECRET` | Name present |
| `ARGON2_SERVICE_SECRET` | Name present. Binding `ARGON2_HASHER` → `kashmiriloom-argon2` remains in the production config |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Names present |
| `RESEND_API_KEY` | Name present |
| `EMAIL_FROM` | **Missing** from secrets and from `vars` |
| `APP_URL` | Name present |
| `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Names present. Stored mode and key prefix **unverified** |
| `RAZORPAY_WEBHOOK_SECRET` | **Missing** |

Optional names that are present: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.

Also present, but **not read by the running Worker**: `ADMIN_EMAIL`, `ADMIN_PASSWORD`. Those are used only by `scripts/bootstrap-admin.ts`.

---

## Razorpay webhook

The exact name is `RAZORPAY_WEBHOOK_SECRET`, read by `readWebhookSecret` in `lib/payments/config.ts`. It is not one of the 17 secrets. Webhook HMAC cannot succeed until that name exists. Checkout configuration does not use this variable.

---

## Email sender

`EMAIL_FROM` is required to send. `readEmailFrom` in `lib/customers/config.ts` returns null unless the value is 6–200 characters and a single line. `RESEND_API_KEY` can be present and the mailer still will not send without a from-address. It is not configured as a plaintext var or as a secret.

---

## Admin authentication

Request-time login does not use `ADMIN_EMAIL` or `ADMIN_PASSWORD`.

`lib/auth/credentials.ts` loads the `Admin` document from MongoDB and compares the submitted password with `passwordHash`. `lib/auth/cookie.ts` seals the session with `ADMIN_SESSION_SECRET` (at least 32 characters). The cookie `secure` flag follows `NODE_ENV`.

`ADMIN_SESSION_SECRET` is configured by name. Length and correctness of the value are unverified.

---

## Razorpay mode

`lib/payments/config.ts` `readTestCheckoutConfig` returns `live-blocked` when `RAZORPAY_MODE` is not `test` or `RAZORPAY_KEY_ID` starts with `rzp_live_`. A live key secret prefix is also rejected. That code is unchanged.

`RAZORPAY_MODE` is stored as a secret, so this check did not confirm the value is `test`. The safeguard still blocks live checkout if the stored value is `live` or the key id is live. Test checkout works only if the stored id starts with `rzp_test_` and the secret passes the length and placeholder checks. Those value checks are **unverified**.

---

## Cloudinary rebuild

`next.config.ts` copies `CLOUDINARY_CLOUD_NAME` into `images.remotePatterns` when the config is evaluated at build time. Runtime URL checks in `lib/products/images.ts` and upload signing in `lib/cloudinary.ts` read the variable on each request.

The current local `.open-next` output contains no `res.cloudinary.com` pattern. Version `6cd683be-…` did not rebuild that bundle. Local catalogue files do not need Cloudinary. Optimized `next/image` URLs on `res.cloudinary.com` still need a future build that sees the cloud name, then a deploy. Storing the name as a secret does not fill the allow-list in the already uploaded script. A rebuild is not required for runtime uploads or for local images.

---

## What this does not prove

Secret names do not prove the values are production rather than preview, that Atlas allows Cloudflare, or that the main isolate can call `ARGON2_HASHER`. No payment, email, or customer data was touched.
