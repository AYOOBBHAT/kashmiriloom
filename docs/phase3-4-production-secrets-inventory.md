# Phase 3.4 — Production secrets inventory

**Status:** Checklist only. **Do not configure** production secrets in this phase.  
**Never** paste real values into git, chat, or reports.

Intended Cloudflare environment: Worker `kashmiriloom` (candidate) + Argon2 Worker `kashmiriloom-argon2` (candidate).  
Current live production secrets remain on **Vercel** (NOT VERIFIED from this workstation).

Customer sessions use hashed tokens in Mongo (`CustomerSession`) — there is **no** separate `CUSTOMER_SESSION_SECRET` env var.

---

## Inventory

| Variable | Secret? | Req? | Consumer | CF env | Validation (no value printing) |
| --- | --- | --- | --- | --- | --- |
| `MONGODB_URI` | Yes | Required | `lib/mongodb.ts` | Worker secrets | URI scheme; DB name **`kashmiriloom`**; Atlas connect; transactions work |
| `ADMIN_SESSION_SECRET` | Yes | Required | `lib/auth/cookie.ts` (≥32 chars) | Worker secrets | Length check; admin login seal/unseal |
| `ARGON2_SERVICE_SECRET` | Yes | Required on CF | Argon2 binding auth | Worker + Argon2 Worker secrets (same value) | Hash/verify via service binding smoke |
| `RAZORPAY_KEY_SECRET` | Yes | Required for pay | payments | Worker secrets | Signature helpers; never log |
| `RAZORPAY_WEBHOOK_SECRET` | Yes | Required for webhooks | `receiveWebhook` | Worker secrets | HMAC on raw body; dashboard webhook test |
| `RESEND_API_KEY` | Yes | Required for mail | reset + order-paid mailers | Worker secrets | Resend API accept (staging mailbox first) |
| `GOOGLE_CLIENT_SECRET` | Yes | Optional* | Google OAuth | Worker secrets | Callback with test account |
| `UPSTASH_REDIS_REST_TOKEN` | Yes | Required | rate limits | Worker secrets | Fail-closed auth/checkout when missing |
| `CLOUDINARY_API_SECRET` | Yes | Optional† | uploads | Worker secrets | Signed upload / usage API |
| `ADMIN_PASSWORD` / `ADMIN_EMAIL` | Yes | Bootstrap only | `pnpm admin:bootstrap` | **Not** Worker runtime | Local/ops bootstrap only |
| `RAZORPAY_KEY_ID` | No‡ | Required for pay | checkout.js + API | Worker vars | Prefix `rzp_live_` only after live code path authorized |
| `RAZORPAY_MODE` | No | Required | `lib/payments/config.ts` | Worker vars | Today code blocks `live` for checkout — **gap** |
| `APP_URL` | No | Required | mail links, Google redirect | Worker vars | `https` canonical origin |
| `EMAIL_FROM` | No†† | Required for mail | mailers | Worker vars | Verified Resend domain/address |
| `UPSTASH_REDIS_REST_URL` | No | Required | rate limits | Worker vars | HTTPS Upstash REST URL |
| `CLOUDINARY_CLOUD_NAME` | No | Optional† | images | Worker vars | `next.config` remotePatterns |
| `CLOUDINARY_API_KEY` | No | Optional† | uploads | Worker vars | Present with secret |
| `GOOGLE_CLIENT_ID` | No | Optional* | Google OAuth | Worker vars | Console origins match `APP_URL` |
| `NEXTJS_ENV` | No | Recommended | OpenNext | Worker vars | `production` in candidate file |
| `RATE_LIMIT_KEY_PREFIX` | No | Optional | Upstash key namespace | Worker vars | Empty or prod-only; **not** `kl-preview:` |
| `PREVIEW_STAGING_GUARD` | No | Preview only | Mongo guard | **Must be absent** on prod | — |
| `PREVIEW_*` diag flags | No | Preview only | diagnostics | **Omit** on prod | — |
| `VERCEL` | No | Platform | rate-limit IP path | Vercel only | Not set on CF |
| `OPEN_NEXT_ORIGIN` | No | Set by OpenNext | Argon2 path + CF IP | Auto on Workers | Present in workerd |

\*Google optional if password-only.  
†Cloudinary optional if not uploading.  
‡Key ID is public to the browser for Checkout but must not be committed casually.  
††Not a password; must be a verified sender identity.

---

## Live Razorpay note

Source currently refuses `RAZORPAY_MODE=live` and `rzp_live_*` for checkout (`readTestCheckoutConfig`). Inventory lists live keys for a **future** authorized enablement. Until that code change, production CF/Vercel cannot take live card payments through this app.

---

## Configuration procedure (future authorization)

```bash
# FUTURE AUTH — sets secrets; do not run now
pnpm exec wrangler secret put MONGODB_URI -c wrangler.production.jsonc
# …repeat for each secret name
# Non-secrets: wrangler.production.jsonc vars or dashboard Variables
```

Validation: confirm **names** present in dashboard; run smoke on dark Worker hostname; never dump secret values.
