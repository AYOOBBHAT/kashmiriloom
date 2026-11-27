# Phase 3.1 — Acceptance Verification Report

**Date:** 2026-11-12  
**Verdict:** Preview is **not** production-ready for cutover. Several acceptance items **PASS**; payment confirmation email is **FAIL** (not implemented); signed-in order history and product-detail cache visibility remain **PARTIAL / NOT TESTED**.

---

## 1. Test objective

Verify production-readiness of the **Cloudflare preview** environment for:

1. Customer order confirmation / history / privacy  
2. Email notifications (payment + Resend)  
3. Catalogue cache consistency after admin-style updates  
4. Worker / OpenNext / Mongo diagnostics  

Then classify each requirement as PASS / FAIL / BLOCKED / NOT TESTED with evidence.

---

## 2. Environment

| Item | Value |
| --- | --- |
| Worker | `kashmiriloom-preview` |
| URL | `https://kashmiriloom-preview.kashmiriloom.workers.dev` |
| Deployed version (this pass) | **`3778c14b-550b-4d9a-80e9-9c258293189b`** |
| Database | Atlas DB name **`kashmiriloom-preview`** only |
| Production Vercel | Untouched |
| DNS | Untouched |
| Razorpay | Test Mode only; **no new payment** created in this pass |
| Existing paid staging order | `KL-PBVCXYJSL847GY2X` / `order_TzCTWrd1jsq3lJ` / `pay_TzCizT…` (`docs/phase2f-razorpay-after-manual.json`) |

---

## 3. Test procedure

1. **Code inspection** of order pages, lookup/cookie privacy, account gate, Resend mailer, `expirePublicCatalogue` / tag invalidation, OpenNext/wrangler config, Mongo reconnect budgets.  
2. **Read-only Worker probes** (`scripts/phase31-order-probe.mjs`) against `/orders/KL-PBVCXYJSL847GY2X`, unknown reference, `/account/orders`, `/shop`.  
3. **Staging DB read** (`scripts/phase31-order-db.mjs`) for paid persistence and guest vs customer linkage.  
4. **Cache probe** (`scripts/phase31-cache-probe.mjs`): preview `POST /api/preview/invalidation-experiment` with `mode=tag`, measure `/shop`, product, collection; restore `shortDescription`.  
5. **Diagnostics inventory** from `open-next.config.ts`, `wrangler.jsonc`, `package.json` scripts, Phase 2E/2F evidence (no warning suppression).  

**Not run (needs separate approval):** new Razorpay payment; payment-confirmation email send (feature missing); logging into a real staging customer mailbox for account history.

---

## 4. Results (classification)

### Task 1 — Customer order confirmation

| Requirement | Result | Notes |
| --- | --- | --- |
| Guest order confirmation page | **PASS** | `/orders/KL-PBVCXYJSL847GY2X` → 200, title Order · KashmiriLoom |
| Product / qty / price on confirmation | **PASS** | Line “Blush Elegance Sozni Shawl”, qty 1, SKU, totals present in HTML |
| Shipping address on confirmation | **PASS** (privacy) | Without `ORDER_VIEW_COOKIE`, address/email **not** in HTML; DB still has city Srinagar |
| Paid status persistence after refresh | **PASS** | DB `paymentStatus=paid`; page shows “payment was captured”; refresh still paid |
| Guest order privacy / unknown reference | **PASS** | Unknown `KL-DOESNOTEXIST0001` → “Order not found”; PII gated by cookie (`lib/orders/lookup.ts`, `view-cookie.ts`) |
| Customer order history (signed-in) | **NOT TESTED** | Paid staging order is **guest** (`customerId` absent). `paidWithCustomerId` count = **0** in staging. No safe signed-in owner to exercise `/account/orders` without creating/linking a customer. |
| Individual account order details | **NOT TESTED** | Same — account detail is thinner by design (name/qty/total) once a customer-owned paid order exists |
| Order visibility after logout/login | **NOT TESTED** | Requires customer-owned order + session cookie lifecycle |
| Account gate without session | **PARTIAL** | Code: `redirect("/login?next=/account")` in `app/(store)/account/layout.tsx`. HTTP `fetch(..., redirect:manual)` returned **200** with no `Location` (OpenNext/PPR soft redirect). Browser navigation still expected to land on login; automate carefully. |

### Task 2 — Email notifications

| Requirement | Result | Notes |
| --- | --- | --- |
| Payment confirmation email trigger | **FAIL** | **Not implemented.** Settle/webhook paths do not call any order mailer. `Mailer` only defines `sendPasswordReset` (`lib/customers/accounts.ts`, `lib/customers/resend.ts`). |
| Resend integration (infra) | **PASS** (reset only) | Phase 2F: `docs/phase2f-resend-inbox.json` — API accept, `last_event`/`status: sent`, preview host in reset URL, single-use |
| Email templates (order) | **FAIL** | No order/payment templates |
| Duplicate notification protection (email) | **NOT TESTED** / N/A | No order email; payment settle/webhook idempotency **PASS** in Phase 2F after-manual |
| Delivery status ≠ HTTP 200 assumption | **PASS** (reset) | 2F checked Resend delivery status `sent`, not page HTTP alone |
| Preview vs production URLs in email | **PASS** (reset) | Reset link host `kashmiriloom-preview.kashmiriloom.workers.dev` |
| Payment email to staging recipient | **BLOCKED** | Requires implementing the feature, then approval to send |

### Task 3 — Cache consistency

| Requirement | Result | Notes |
| --- | --- | --- |
| Tag-based invalidation (no broad `revalidatePath`) | **PASS** | Admin saves use `revalidateTag("catalogue","max")` only (`lib/catalogue/public-cache.ts`) |
| `/shop` reflects update | **PASS** | Marker visible on attempt 2 (~1.5s after tag mutate); no hang/1101 in samples |
| Collection page reflects update | **PASS** | `/collections/kani` hit on attempt 2 |
| Product detail reflects update | **PARTIAL** | `/products/nishat` never showed `shortDescription` marker (field likely not rendered on detail). No hang. |
| Restore test data | **PASS** | Probe stripped `p31-cache-*` markers and re-tagged |
| Worker hangs / prerender timeouts during probe | **PASS** (this run) | No hung samples; prior Phase 2F proved `revalidatePath` hangs — kept off public catalogue |

One intermittent **500** on invalidation API before a successful retry — treat as Worker flake under load, not as approval to widen path revalidation.

### Task 4 — Worker diagnostics

| Item | Result | Evidence |
| --- | --- | --- |
| Cache Components `setTimeout()` warning | **PASS** (known / accepted) | Observed in Phase 2F wrangler tail; Cache Components kept enabled per policy |
| PPR compatibility | **PASS** (enabled) | Build routes show ◐ Partial Prerender; `enableCacheInterception: false` for streaming |
| `DOQueueHandler` warning | **PASS** (known) | Bound in `wrangler.jsonc`; local-dev warning expected; production Worker uses DO migration `v1` |
| KV incremental cache | **PASS** | `NEXT_INC_CACHE_KV` binding; `open-next.config.ts` uses `kvIncrementalCache` |
| R2 availability | **BLOCKED** / deferred | Comment in `open-next.config.ts`: R2 subscription error 10042; KV used for preview |
| OpenNext middleware-manifest patch | **PASS** (required) | `scripts/patch-opennext-middleware-manifest.mjs` in `cf:build` / `cf:deploy` |
| Windows symlink workaround | **PASS** (required) | `scripts/patch-opennext-win-symlinks.mjs` in CF scripts |
| Worker CPU / memory limits | **PARTIAL** | No fresh CPU profile this pass; catalogue concurrency previously green; observability sampling 0.05 |
| MongoDB reconnect + concurrency | **PASS** | Reconnect waiter budgets in `lib/mongodb.ts`; `docs/phase2f-mongo-recovery.json` usable/recovery true; Phase 2F catalogue 1/2/4/8 PASS |

Warnings/patches were **not** suppressed or removed.

---

## 5. Evidence

| Artifact | Purpose |
| --- | --- |
| `docs/phase3-1-order-probe.json` | Guest confirmation / privacy / shop probes |
| `docs/phase3-1-order-db.json` | Paid guest order DB snapshot |
| `docs/phase3-1-cache-probe.json` | Tag invalidation timings + restore |
| `docs/phase2f-razorpay-after-manual.json` | Real Standard Checkout paid settle + webhook idempotency |
| `docs/phase2f-resend-inbox.json` | Resend password-reset delivery (not order mail) |
| `docs/phase2f-mongo-recovery.json` | Mongo usable + recovery |
| `app/(store)/orders/[reference]/page.tsx` | Confirmation UI |
| `lib/orders/lookup.ts`, `lib/orders/view-cookie.ts` | Privacy |
| `lib/customers/resend.ts` | Resend (reset only) |
| `lib/catalogue/public-cache.ts` | Tag-only expiry |
| `open-next.config.ts`, `wrangler.jsonc` | Worker cache stack |

**Commands used (representative):**

```bash
node scripts/phase31-order-probe.mjs
node scripts/phase31-order-db.mjs
node scripts/phase31-cache-probe.mjs
npx wrangler deployments list --name kashmiriloom-preview
```

---

## 6. Defects

1. **No payment / order confirmation email** after paid settle (product gap for Phase 3 acceptance).  
2. **Account order history cannot be verified** with current staging data (no paid orders with `customerId`).  
3. **Product detail pages do not surface `shortDescription`**, so cache probes for that field on `/products/[slug]` are inconclusive (shop/collection OK).  
4. **HTTP automation of `/account/*` redirects** returns 200 without `Location` under OpenNext/PPR — soft redirect; use browser or follow RSC redirects for auth tests.  
5. **Intermittent 500** on staging invalidation probe API under load (retry succeeded).

---

## 7. Remaining risks

1. Preview still on **KV** (not R2); production CF cutover needs R2 decision.  
2. Tag SWR (`revalidateTag(..., "max")`) allows brief catalogue staleness (documented; typically &lt; few seconds on shop/collection).  
3. Reintroducing **`revalidatePath` on `/shop`** will hang Workers (Phase 2F proven).  
4. Guest confirmation **without cookie** shows commercial lines but hides PII — reference secrecy remains a control.  
5. Cache Components `setTimeout` / `waitUntil` limits remain a platform constraint.  
6. No new live/Test payment was created in 3.1; payment path relies on Phase 2F Standard Checkout evidence.

---

## 8. Recommended next action

1. **Implement** payment confirmation email (Resend) with preview `APP_URL`, idempotent send keys, staging-only recipient — then request approval to send.  
2. **Create or link** one staging **customer-owned** paid order (or register + place test order) to verify `/account/orders` logout/login — may need payment approval.  
3. Decide whether product detail should render fields used for cache acceptance, or accept shop/collection as the catalogue freshness SLAs.  
4. Keep Vercel production as primary until email + account history are green and R2/Worker ops checklist is signed off.  
5. **Do not** prepare production CF DNS cutover yet.

**Phase 3.1 gate:** incomplete — **FAIL** on payment email; **NOT TESTED** on signed-in order history. Safe to continue Phase 3 engineering on those gaps; **not** ready for production deployment preparation.
