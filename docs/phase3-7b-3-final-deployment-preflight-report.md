# Phase 3.7B.3 — Final Production Deployment Safety Preflight

**Type:** Read-only audit + local documentation.  
**Date of checks:** 2026-11-13.  
**Active production:** Vercel (unchanged).  
**No deploy, secret put, Worker create/delete, DO migration, DNS, payment, email, or Mongo mutation in this phase.**

Statuses: **PASS** | **FAIL** | **NOT VERIFIED** | **BLOCKED** | **READY** | **PENDING_WORKER_CREATION** | **NOT REQUIRED**

---

## 1. Stub Worker incident

**Cause:** Non-interactive `wrangler secret put MONGODB_URI --name kashmiriloom` auto-accepted “create Worker?” and uploaded a stub.

| Item | Evidence | Status |
| --- | --- | --- |
| Account | `1932ff1e31ef461c9381447e8afc936a` (API URLs in Wrangler logs) | **PASS** |
| Worker name | `kashmiriloom` | **PASS** |
| Creation | Upload version `839b7eb7-6e63-40b7-ae8e-ef39e21b8f6d` at `2026-11-12T15:25:47.882Z`; log “Creating new Worker” in `wrangler-2026-11-12_15-25-45_140.log` | **PASS** |
| Secret version | `63df6824-bf4f-4158-9e33-97b5dbdc200d` at `2026-11-12T15:25:50.120Z`; secret name `MONGODB_URI` only | **PASS** |
| Deletion | Log `Successfully deleted kashmiriloom` at `2026-11-12T15:26:14.550Z` (`wrangler delete --force`) | **PASS** |
| Current absence | Deployments API `10007` on 2026-11-13 | **PASS** |
| Routes / workers.dev on stub | Wrangler logs omit API response bodies. Stub was **not** deployed from `wrangler.production.jsonc` (`workers_dev: false` was not that upload). Public triggers | **NOT VERIFIED** |
| DO migration `v1` on stub | Command was `secret put`, not `wrangler deploy -c wrangler.production.jsonc`. No migration declaration was sent with that stub | **PASS** (not applied) |
| Residual script | API now says Worker does not exist | **PASS** |
| Residual DO namespace / billing line items | No account audit-log API was available in this session | **NOT VERIFIED** |
| Secret value leaked | Value was never printed. Stdin to the probe was empty/unknown; stub deleted | **PASS** (no value in reports) |

Lifetime of the stub: about **27 seconds** (15:25:47Z → 15:26:14Z).

---

## 2. Production configuration

File: `wrangler.production.jsonc`. Dry-run bindings confirmed 2026-11-13 (`--dry-run: exiting now`).

| Check | Result | Status |
| --- | --- | --- |
| Name `kashmiriloom` | Yes | **PASS** |
| `workers_dev: false` | Yes | **PASS** |
| Active `routes` / `route` / `custom_domains` | None (comments only) | **PASS** |
| KV `5b589316e16948a5bf799c569671a6c5` | Dry-run binding | **PASS** |
| D1 `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` | Dry-run `kashmiriloom-tag-cache` | **PASS** |
| Migration `v1` / `new_sqlite_classes: ["DOQueueHandler"]` | Declared | **PASS** |
| Class exported by OpenNext bundle | `.open-next/worker.js` exports `DOQueueHandler` after `cf:build` | **PASS** |
| `ARGON2_HASHER` → `kashmiriloom-argon2` | Dry-run | **PASS** |
| Hasher secret present (name only) | `ARGON2_SERVICE_SECRET` on hasher @ `f47eb319-47c8-4059-830e-15c8fc1d8b8b` | **PASS** |
| Compat `2025-10-08` + `nodejs_compat` + `global_fetch_strictly_public` | Yes | **PASS** |
| `main` `.open-next/worker.js`, assets `.open-next/assets` | Yes | **PASS** |
| Preview KV `c79badc1…` / D1 `f8c060d8…` / probe hasher | Not in production file | **PASS** |
| Secret values in config | Only var `NEXTJS_ENV=production` | **PASS** |
| Preview Worker | Still latest `8d537c95-…` (list only) | **PASS** |

---

## 3. Secret readiness

Caller Worker does not exist, so no caller secret can be set without creating it. **Do not** run non-interactive `wrangler secret put` against a missing name.

| Item | Classification | Notes |
| --- | --- | --- |
| `MONGODB_URI` | **PENDING_WORKER_CREATION** | Required. Missing → `CatalogueAccessError` on DB access, not process crash at boot |
| Cloudinary trio | **NOT REQUIRED** for storefront reads; **PENDING_WORKER_CREATION** if uploads needed | Optional |
| Razorpay **live** keys | **NOT REQUIRED** | `readTestCheckoutConfig` blocks `live` / `rzp_live_*` |
| Razorpay test key id/secret + webhook | **PENDING_WORKER_CREATION** | Required before CF checkout/webhooks |
| `RESEND_API_KEY` + `EMAIL_FROM` | **PENDING_WORKER_CREATION** | Mail fails closed if absent |
| Upstash URL + token | **PENDING_WORKER_CREATION** | Auth/checkout/payment limits fail closed |
| `ADMIN_SESSION_SECRET` (≥32) | **PENDING_WORKER_CREATION** | Admin login “not configured” if short/missing |
| Customer session secret | **NOT REQUIRED** | Mongo hashed tokens; no env var |
| Google OAuth | **NOT REQUIRED** | Optional; disabled if incomplete |
| `ARGON2_SERVICE_SECRET` on hasher | **READY** | Name configured; value not readable from API |
| Same secret on `kashmiriloom` | **PENDING_WORKER_CREATION** | Must be the **existing** hasher value, not a new random secret |
| `APP_URL` | **PENDING_WORKER_CREATION** | Canonical https origin, not preview workers.dev |
| `NEXTJS_ENV` | **READY** | Already in production `vars` |
| `PREVIEW_*` / `PREVIEW_STAGING_GUARD` | **NOT REQUIRED** | Must stay absent |
| `OPEN_NEXT_ORIGIN` | **READY** (platform) | Injected by OpenNext on Workers |

**Can the Worker start before secrets?** The isolate can boot: missing secrets do not prevent the script from loading. Catalogue, auth, payments, and mail **fail closed** on first use. With `workers_dev: false` and no routes, that incomplete Worker is not a public storefront. Vercel keeps serving production.

---

## 4. Argon2 matching plan

The hasher already holds one `ARGON2_SERVICE_SECRET` (Phase 3.7A). Cloudflare will not return that value. A newly generated secret on `kashmiriloom` **will not match**.

**Procedure after the Worker exists (not run now):**

1. Use the original value retained from Phase 3.7A in a password manager or equivalent. Do not read it from logs or git (`.dev.vars` was deleted after verification).
2. Pipe it on stdin only:

```bash
pnpm exec wrangler secret put ARGON2_SERVICE_SECRET -c wrangler.production.jsonc
```

3. Confirm the **name** with `wrangler secret list -c wrangler.production.jsonc`. Do not print the value.
4. If the original value was not retained, matching is **BLOCKED** until a separate authorization rotates the secret on **both** `kashmiriloom-argon2` and `kashmiriloom` together. Do not rotate in this phase.

Retention of the Phase 3.7A value outside Cloudflare: **NOT VERIFIED**.

---

## 5. Durable Object migration

| Topic | Assessment | Status |
| --- | --- | --- |
| Tag `v1`, class `DOQueueHandler`, `new_sqlite_classes` | Declared; no prior production history (Worker absent) | **PASS** |
| Irreversible | Yes. Removing the block does not un-apply. Code rollback cannot target a version before the lifecycle change | **PASS** |
| Partial apply | Cloudflare treats DO lifecycle changes as atomic with `wrangler deploy`. A failed deploy should be retried with the same tag, not a second `v1` | **PASS** (docs) |
| Rollback needs a later migration | Only to delete/rename the class. Not a code rollback | **PASS** |
| OpenNext needs it immediately | Yes for `queue: doQueue`. Payments/Mongo do not | **PASS** |
| Applied now | No | **PASS** |

---

## 6. First-deployment command (do not run)

```bash
pnpm exec wrangler deploy -c wrangler.production.jsonc
```

Do **not** use `pnpm cf:deploy` (preview `wrangler.jsonc`).

| Effect | Happens? | Status |
| --- | --- | --- |
| Creates Worker `kashmiriloom` | Yes | **READY** (config) |
| Publishes full OpenNext bundle + assets | Yes | **READY** |
| Applies DO migration `v1` and creates prod DO namespace | Yes | **READY** |
| Binds prod KV + D1 (existing IDs) | Yes | **PASS** |
| Binds `ARGON2_HASHER` to existing hasher | Yes | **PASS** |
| Attaches routes / custom domains | No | **PASS** |
| Honors `workers_dev: false` | Config says yes; live “no targets” confirm after deploy | **NOT VERIFIED** until deploy |
| Package deploy hooks | None in `package.json` for this command | **PASS** |
| Other resource creation | DO namespace only; KV/D1/Argon2 already exist | **PASS** |
| Leaves Worker deployed without secrets | Yes, until the secret-put step | **PASS** |

**Sequence after separate authorization:**

1. Deploy with the command above.
2. `wrangler secret list` / `deployments list` — confirm name, version, no routes.
3. `secret put` each required name via stdin against the **existing** Worker (`-c wrangler.production.jsonc`).
4. Health-check only through a private binding or temporary authorized route — not by turning on workers.dev by default.

---

## 7. Operations and rollback

| Action | How |
| --- | --- |
| Vercel stays production | No DNS change in this config. Confirm the live domain still points at Vercel (dashboard / `dig`) after any future deploy |
| Confirm no public CF hostname | `workers_dev: false`, no `routes`. After deploy, Wrangler should report no targets. If a workers.dev URL appears, set `workers_dev: false` and redeploy; remove any dashboard routes |
| Inspect status | `pnpm exec wrangler deployments list -c wrangler.production.jsonc` |
| Roll back **code** | `wrangler rollback <version-id> -c wrangler.production.jsonc` **only to a version after** migration `v1` |
| Cannot roll back | Migration `v1` / the DO namespace. Deleting the class needs a new migration tag |
| Secrets fail | Worker stays private. Fix with another `secret put`. Do not attach a domain until names are listed |
| Incomplete storefront | Keep routes off until secrets and a private smoke pass |

---

## 8. Local validation (2026-11-13)

| Check | Result | Status |
| --- | --- | --- |
| `tsc --noEmit` | Pass | **PASS** |
| Scoped ESLint | Pass | **PASS** |
| Preview isolation tests | 2/2 | **PASS** |
| `next build` | Pass | **PASS** |
| `cf:build` | Pass | **PASS** |
| `wrangler deploy --dry-run -c wrangler.production.jsonc` | Exit 0; correct bindings; no upload | **PASS** |

---

## 9. Blocking issues

1. **Argon2 value retention — NOT VERIFIED.** Deploy can proceed, but customer password hashing on CF stays broken until the **same** hasher secret is supplied. If that value was not saved, a dual-Worker rotation is required under new authorization.
2. All other caller secrets are **PENDING_WORKER_CREATION** by design.
3. Live absence of a public hostname is **NOT VERIFIED** until the real deploy.
4. Stub routes/billing audit trail beyond Wrangler logs is **NOT VERIFIED**. None of these require recreating the stub.

No configuration **FAIL**.

---

## 10. Verdict

**READY** to authorize the first private deploy of `kashmiriloom` with `pnpm exec wrangler deploy -c wrangler.production.jsonc`, followed immediately by stdin `secret put` (including the existing Argon2 secret).

Not authorized by this report. Vercel remains production. Migration `v1` will be permanent once that deploy succeeds.

---

## Confirmation

This phase did not deploy, delete, or create a Worker, did not put secrets, and did not apply Durable Object migration `v1`.
