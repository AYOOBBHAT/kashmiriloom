# Phase 3.9B — Production Runtime Configuration Execution Plan

**Status:** Preparation only. No command in this document was run.  
**Worker:** `kashmiriloom`  
**Config:** `wrangler.production.jsonc` (do not edit it in this phase)  
**Last listed version:** `42783eb4-5b99-4560-8392-cff24d6bedb0` (Secret Change, 2026-11-16T16:24:54Z)  
**Wrangler:** 4.159.0  
**Vercel** remains the public site.

`secret put` on this already-existing Worker does **not** upload a new script. On this account it creates a deployment whose source is `Secret Change` and keeps the previously uploaded program. Bindings (KV, D1, Durable Object, `ARGON2_HASHER`, `workers_dev: false`) came from the script upload `b88e1d75-…` and were still the Worker after later secret-change versions. A secret change does not re-read `wrangler.production.jsonc` and does not attach routes. If Wrangler says the Worker does not exist, stop. Do not let it create a stub.

`pnpm exec wrangler deploy -c wrangler.production.jsonc` is a different operation. It uploads the OpenNext bundle and is required only for a rebuild. It is not part of secret configuration.

Enter every value from a password manager into Wrangler’s hidden prompt, or pipe stdin without echoing. Wrangler 4.159.0 has no `--value` flag. Do not put values in the command line, shell history, git, or chat.

---

## Executive summary

Thirteen names are still missing. `ARGON2_SERVICE_SECRET` is already on both Workers and must not be rotated. All missing names can be added with `secret put` and no code deploy. `CLOUDINARY_CLOUD_NAME` is also read when `next.config.ts` builds `images.remotePatterns`. Whether version `b88e1d75-…` was built with that name set is **not recorded**. Local catalogue files do not need Cloudinary. Optimized `next/image` requests for `res.cloudinary.com` fail the allow-list if the build saw an empty name. Runtime approval of Cloudinary URLs uses the secret and does not need a rebuild.

Live Razorpay stays blocked. No DNS change is in this plan.

---

## Verified inventory

Names are the identifiers read by the cited modules.

| Name | Kind | Need | Consumer | Feature | Now | How to add | Later check |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `MONGODB_URI` | Secret | Required | `lib/mongodb.ts` | All database features | Missing | `secret put` | One read. No write. Do not print the URI |
| `UPSTASH_REDIS_REST_URL` | Non-secret | Required | `lib/rate-limit/shared.ts` | Auth, checkout, payment limits | Missing | `secret put` (avoids editing vars) | One allowed attempt, then stop |
| `UPSTASH_REDIS_REST_TOKEN` | Secret | Required | same | Same | Missing | `secret put` | Same request. No new limit policy |
| `RESEND_API_KEY` | Secret | Required to send | `lib/customers/resend.ts`, `lib/orders/order-mailer.ts` | Reset and paid-order mail | Missing | `secret put` | One message to a test mailbox only, under a later approval |
| `EMAIL_FROM` | Non-secret | Required to send | `lib/customers/config.ts` `readEmailFrom` | From address, length 6–200, one line | Missing | `secret put` | Same test message |
| `APP_URL` | Non-secret | Required for links | `readAppUrl` | Reset links and Google origin. https, origin only | Missing | `secret put` | Confirm the origin string. Do not send mail yet |
| `RAZORPAY_KEY_ID` | Semi-public | Required for test pay | `lib/payments/config.ts` | Must start with `rzp_test_` | Missing | `secret put` | Read config result `ok` without creating an order |
| `RAZORPAY_KEY_SECRET` | Secret | Required for test pay | same | Length at least 8, not a placeholder, not `rzp_live_` | Missing | `secret put` | Same |
| `RAZORPAY_WEBHOOK_SECRET` | Secret | Required for webhooks | `readWebhookSecret` | HMAC on the raw body. Length at least 8 | Missing | `secret put` | Verify a fixture signature locally. Do not call Razorpay |
| `RAZORPAY_MODE` | Non-secret | Required | `readTestCheckoutConfig` | Must be `test`. `live` returns `live-blocked` | Missing (code defaults to `test`) | `secret put` the value `test` | Same config read |
| `ADMIN_SESSION_SECRET` | Secret | Required for admin | `lib/auth/cookie.ts` | iron-session. Trimmed length at least 32 | Missing | `secret put` | Admin login page says configured. Do not change the password |
| `GOOGLE_CLIENT_ID` | Non-secret | Optional | `readGoogleConfig` | Google sign-in only | Missing | `secret put` if Google is in scope | Config object non-null. No login |
| `GOOGLE_CLIENT_SECRET` | Secret | Optional | same | Same. Length at least 8 | Missing | `secret put` if Google is in scope | Same |
| `CLOUDINARY_CLOUD_NAME` | Non-secret | Optional | `lib/cloudinary.ts`, `lib/products/images.ts`, `next.config.ts` | Uploads, URL allow-list, and **build-time** `remotePatterns` | Missing | `secret put` for runtime. Rebuild only for `next/image` | See section 8 |
| `CLOUDINARY_API_KEY` | Sensitive | Optional | `lib/cloudinary.ts` | Signed uploads | Missing | `secret put` | No upload in this plan |
| `CLOUDINARY_API_SECRET` | Secret | Optional | same | Same | Missing | `secret put` | No upload |
| `ARGON2_SERVICE_SECRET` | Secret | Required | Caller and `kashmiriloom-argon2` | Customer passwords | **Present on both** | Do not put a new value | Main isolate still not invoked |

Optional limit overrides (`AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`, `ORDER_RATE_LIMIT_*`, `PAYMENT_RATE_LIMIT_*`) stay unset. Defaults are 5, 10, and 20 attempts per 15 minutes. `RATE_LIMIT_KEY_PREFIX` stays unset so production keys use `kl:`, not `kl-preview:`.

Do not set `PREVIEW_STAGING_GUARD` or any `PREVIEW_*` diagnostic.

---

## Exact commands

Run from the repo root only after the checklist step is approved. Repeat the put command once per name. The prompt asks for the value.

```bash
pnpm exec wrangler deployments list -c wrangler.production.jsonc
pnpm exec wrangler secret put MONGODB_URI -c wrangler.production.jsonc
pnpm exec wrangler secret put UPSTASH_REDIS_REST_URL -c wrangler.production.jsonc
pnpm exec wrangler secret put UPSTASH_REDIS_REST_TOKEN -c wrangler.production.jsonc
pnpm exec wrangler secret put RESEND_API_KEY -c wrangler.production.jsonc
pnpm exec wrangler secret put EMAIL_FROM -c wrangler.production.jsonc
pnpm exec wrangler secret put APP_URL -c wrangler.production.jsonc
pnpm exec wrangler secret put RAZORPAY_MODE -c wrangler.production.jsonc
pnpm exec wrangler secret put RAZORPAY_KEY_ID -c wrangler.production.jsonc
pnpm exec wrangler secret put RAZORPAY_KEY_SECRET -c wrangler.production.jsonc
pnpm exec wrangler secret put RAZORPAY_WEBHOOK_SECRET -c wrangler.production.jsonc
pnpm exec wrangler secret put ADMIN_SESSION_SECRET -c wrangler.production.jsonc
pnpm exec wrangler secret list -c wrangler.production.jsonc
```

Google and Cloudinary use the same `secret put` form and only if that feature is approved. Do not run `secret put ARGON2_SERVICE_SECRET`.

Each successful put creates a new Secret Change version. Expect the previous version id to move down the list. KV, D1, the Durable Object, and `ARGON2_HASHER` stay on the uploaded script. Confirm with `secret list` that the new name exists and that no value is printed.

---

## MongoDB

The URI must start with `mongodb://` or `mongodb+srv://`. Put the database name `kashmiriloom` in the path. If the path is empty, `lib/mongodb.ts` selects `kashmiriloom` anyway. Do not use `kashmiriloom-preview`.

The driver uses `maxPoolSize: 2`, `serverSelectionTimeoutMS: 5000`, `maxIdleTimeMS: 10000`, and `bufferCommands: false`.

Cloudflare Workers do not have a stable egress IP. Atlas must allow that egress, which in practice means an allow entry of `0.0.0.0/0` or Private Link that this account does not have. This plan does not change Atlas. If the allow list is only a Vercel or office IP, the read-only check will time out in five seconds. That result is a network finding, not a license to open Atlas inside this phase.

A safe check is a single `findOne` or `ping` through a private invocation, with no `insert`, `update`, or `delete`. No such invocation exists while the Worker has no route. Do not point a laptop script at production using a pasted URI in the terminal transcript. After the secret is on the Worker, the check waits for a private smoke of the main isolate.

---

## Upstash

Consumers are `readUpstashConfig` and `consumeLimit`. The URL must be `https://`, at most 200 characters. The token length must be 20–500. Missing or bad Redis returns `unavailable`, and login, checkout, and payment actions are refused. That is fail-closed. There is no production in-memory fallback.

Test, after the secret exists and a private request path exists: one request that should be allowed. Do not loop, do not change `AUTH_RATE_LIMIT_MAX`, and do not flush the Redis database. A second request is unnecessary. Production prefix will be `kl:`.

---

## Resend

`RESEND_API_KEY` shorter than 8 characters makes the client null. `EMAIL_FROM` must be 6–200 characters and a single line, and it must be a verified sender. `APP_URL` is the link origin inside the message.

Do not send mail in the configuration step. A later approved test sends one password-reset or order message to an operator-owned address, then stops. Do not use a customer address.

---

## Razorpay

`readTestCheckoutConfig` returns `live-blocked` when `RAZORPAY_MODE` is not `test` or the key id starts with `rzp_live_`. Placeholders and secrets shorter than 8 characters return `unconfigured`. `readWebhookSecret` returns null unless the mode is `test` or `live` and the webhook secret is at least 8 characters. Webhook code checks the HMAC on the raw body with that secret.

Configure `RAZORPAY_MODE` as `test` and a `rzp_test_` key id. Do not call Razorpay and do not create an order. Verification is in-process: the config result is `ok` and the mode is test. A fixture HMAC can be checked offline. No live payment can start through this code while the guard remains.

---

## Admin session secret

The variable is `ADMIN_SESSION_SECRET`. After trim it must be at least 32 characters. Generate it later with the OS CSPRNG (`RandomNumberGenerator` on Windows, or `openssl rand -base64 48`). Do not use `Get-Random`. Do not generate it in this phase. Store it in the password manager. It must not be the preview admin secret. Do not change the admin password or the session TTL.

---

## Cloudinary build time

| Use | When |
| --- | --- |
| `next.config.ts` `images.remotePatterns` for `res.cloudinary.com/<cloud>/image/upload/**` | **Build.** Empty name means an empty allow-list in that build |
| `cloudinaryCloudName()` / `isApprovedImageUrl` | **Runtime** secret |
| Upload signing in `lib/cloudinary.ts` | **Runtime** name, key, and secret |
| Files in `LOCAL_IMAGES` and imported shawl paths | Neither Cloudinary nor a rebuild |

The OpenNext bundle uploaded as `b88e1d75-…` was not labeled with whether `CLOUDINARY_CLOUD_NAME` was set in that build environment. Treat the baked allow-list as **unknown**. Local images still render. A Cloudinary URL passed through `next/image` can be rejected until a build that saw the cloud name is deployed. That rebuild is a separate approval and is not required to store the runtime secret.

---

## Ordered checklist

| Step | Action | Expected | Risk | Rollback | New version? |
| --- | --- | --- | --- | --- | --- |
| 1 | `deployments list -c wrangler.production.jsonc` | Latest id is `42783eb4-…` or a later secret-change you already made. Worker exists | None | Stop if the name is missing | No |
| 2 | Do not edit `vars` | `NEXTJS_ENV` stays `production` | Editing the file and deploying republishes the app and reapplies migration `v1` | Revert the file. Do not deploy | No, if the file stays untouched |
| 3 | `secret put MONGODB_URI` | Name appears in `secret list`. Value not shown | Wrong database, or Atlas blocks Cloudflare | `secret put` the retained previous URI, or remove the name only under a new approval | Yes, Secret Change |
| 4 | Read-only connectivity | One read succeeds, or a five-second selection error | A write script would mutate production | Do not write. Fix the URI or Atlas only under a new approval | No |
| 5 | `secret put` both Upstash names | Both names listed | Token from the preview database would share or collide counters if the prefix were `kl-preview:` | Put the previous values if retained | Yes, one Secret Change per put |
| 6 | One allowed rate-limit request | Decision `ok`, not `unavailable` | Repeating the call can lock the test address for 15 minutes | Wait for the window. Do not delete Redis keys | No |
| 7 | `secret put` `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL` | Three names listed | Wrong `APP_URL` would poison later links | Put the retained previous values | Yes, per put |
| 8 | Hold email | No message | Sending now hits a real mailbox | Do not send | No |
| 9 | `secret put ADMIN_SESSION_SECRET` | Name listed. Length at least 32, not preview’s | A short value leaves admin unconfigured | Put a new CSPRNG value only if this one was not saved | Yes, Secret Change |
| 10 | `secret put` `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Mode `test`, id prefix `rzp_test_` | A live id is stored but checkout returns `live-blocked` | Put test values again | Yes, per put |
| 11 | Config read only | `readTestCheckoutConfig` is `ok` and not `live-blocked`. No Razorpay HTTP call | An order API call would create a test order | Do not call the API | No |
| 12 | Decide Cloudinary | Runtime secret optional. Rebuild only if `next/image` must allow the cloud host | A deploy republishes the Worker | Do not deploy until that approval | Rebuild deploy: yes, Upload. Secret only: Secret Change |
| 13 | Main-isolate Argon2 | A private request on `kashmiriloom` hashes with the existing secret | The hasher test did not call this isolate | Do not rotate Argon2 to “fix” a failed smoke | No, if no new secret is put |
| 14 | `secret list` and `deployments list` | Every approved name present. No route added. `workers_dev` still false | A route would publish the unfinished site | Remove any accidental route before DNS | No |

---

## Rollback

Vercel is unchanged, so the public site does not move. To undo a bad secret, `secret put` the previous value from the password manager. Cloudflare cannot show the current value. Do not delete `kashmiriloom`. Do not remove migration `v1`. Do not run `pnpm cf:deploy`.

---

## Uncertainties

1. Atlas is not known to allow Cloudflare egress.
2. The Cloudinary allow-list inside bundle `b88e1d75-…` was not recorded.
3. This plan did not re-fetch the binding list after the last secret change. History shows secret changes did not replace the uploaded script. A future put should be followed by a binding check if Wrangler’s output looks like an upload rather than `Secret Change`.
4. There is still no private URL for steps 4, 6, and 13. Those checks wait until a private invocation is approved. They are not a reason to enable `workers_dev`.

---

## Separate approval required

- Every `secret put` above.
- Any Atlas allow-list change.
- The one test email.
- Any Razorpay API call, including a test order.
- Any OpenNext rebuild or `wrangler deploy`.
- Any route, DNS, or `workers_dev` change.
- Generating `ADMIN_SESSION_SECRET`.
- Google or Cloudinary, if those products are not required for the first private smoke.
- Rotating `ARGON2_SERVICE_SECRET`.

Stop here. Do not configure the Worker until that approval is explicit.
