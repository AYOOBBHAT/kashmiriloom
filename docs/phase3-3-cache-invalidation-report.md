# Phase 3.3 — Payment/Webhook Cache Invalidation Remediation

**Date:** 2026-11-12  
**Status:** Complete (local remediation + tests; **no deploy**)  
**Constraint:** No deploy, DNS, payments, emails, or production writes.

---

## 1. All original `revalidatePath` call sites

| File | Paths | When |
| --- | --- | --- |
| `app/(store)/checkout/payment-actions.ts` | `/`, `/shop`, `/admin`, `/admin/orders`, `/orders/{ref}`, `/admin/orders/{ref}` | After successful confirm |
| `app/api/razorpay/webhook/route.ts` | `/shop`, `/admin`, `/admin/orders` | After webhook 200 && !duplicate |
| `app/(store)/checkout/actions.ts` | `/`, `/shop`, collections, `/admin`, `/admin/orders`, `/products/{slug}` | After placeOrder stock reserve |
| `app/admin/order-actions.ts` | `/admin`, `/admin/orders`, `/admin/orders/{ref}`, `/`, `/shop` | After fulfilment save |
| `app/api/preview/invalidation-experiment/route.ts` | shop / product / collections | Preview experiment (unchanged) |

Tag helpers (pre-existing): `expirePublicCatalogue` / `revalidatePublicCatalogue` → `revalidateTag("catalogue", "max")`.

---

## 2. Call graph

```text
1) Successful payment confirmation
   confirmCheckout → confirmTestPayment → settlePayment (paid + notify)
   THEN (before fix): expirePublicCatalogue + revalidatePath×6
   Stock at settle: unchanged (reserved at placeOrder)

2) Successful webhook settlement
   POST webhook → receiveWebhook → settle/fail
   THEN (before fix): revalidatePublicCatalogue + revalidatePath×3
   Duplicate: invalidation skipped

3) Duplicate webhook
   receiveWebhook → { status:200, duplicate:true } → no invalidation

4) Failed payment
   confirm: early return, no invalidation
   webhook failed: may return 200 non-duplicate without stock change

5) Order cancellation (admin fulfilment → cancelled)
   commitFulfilmentChange restores stock
   THEN: expirePublicCatalogue (+ paths before fix)

6) Stock release (releaseHold via reconcileUnpaidOrder)
   Restores stock; historically NO catalogue invalidation (cacheLife minutes)
```

### Dynamic vs cached

| Surface | Strategy | Path revalidate needed? |
| --- | --- | --- |
| `/orders/*`, `/account/orders*` | `connection()` + live Mongo | **No** |
| Admin orders | Auth + live queries | **No** |
| Shop / product / collection catalogue | `"use cache"` + tag `catalogue` + `cacheLife("minutes")` | Tag only when stock/catalogue mutates |

---

## 3. Root cause analysis

Cloudflare Workers + OpenNext + Cache Components: `revalidatePath` scheduled ISR/`waitUntil` path regeneration that contended with `"use cache"` catalogue fills and hung requests (~60s). Tag-only `revalidateTag("catalogue", "max")` was already the proven admin fix.

Payment/webhook paths still called `revalidatePath` **after** settlement succeeded. That:

- Did not improve order correctness (order pages are dynamic / `no-store`)
- Did not change stock (settle does not mutate `stockQuantity`)
- Added hang risk on the critical payment return / webhook response path
- Could not reverse a settled payment if invalidation failed (invalidation ran after settle; settlement does not import `next/cache`)

---

## 4. Changes made

| File | Change |
| --- | --- |
| `app/(store)/checkout/payment-actions.ts` | Removed all `revalidatePath` and catalogue expiry; return `confirmTestPayment` only |
| `app/api/razorpay/webhook/route.ts` | Removed all invalidation; return webhook status only |
| `app/(store)/checkout/actions.ts` | Keep `expirePublicCatalogue()` after stock reserve; remove all `revalidatePath` and collection path fan-out |
| `app/admin/order-actions.ts` | Keep `expirePublicCatalogue()` after fulfilment; remove all `revalidatePath` |
| `tests/payment-cache-invalidation.test.ts` | **New** regression contract |
| `tests/collection-paths.test.ts` | Assert tag-only checkout invalidation |
| `tests/catalogue-visibility.test.ts` | Assert webhook has no path/tag invalidation |

**Unchanged:** `settlePayment`, signatures, webhook idempotency, stock math, order status transitions, `lib/payments/service.ts`, Argon2, Cache Components/PPR, preview experiment route.

---

## 5. Remaining `revalidatePath` calls and justification

| Site | Kept? | Why |
| --- | --- | --- |
| `app/api/preview/invalidation-experiment/route.ts` | **Yes** | Staging-only experiment comparing tag vs path; not on payment path |
| Payment / webhook / placeOrder / fulfilment | **Removed** | Not required; hang risk |

No production payment/webhook `revalidatePath` retained. No hang repro needed for retention.

---

## 6. Tests executed and results

| Check | Result | Evidence |
| --- | --- | --- |
| TypeScript `tsc --noEmit` | **PASS** | `docs/phase3-3-tsc.txt` |
| Scoped ESLint (touched files) | **PASS** | EXIT 0 (`docs/phase3-3-eslint.txt` empty) |
| `tests/payment-cache-invalidation.test.ts` (+ collections, seo, structured-data) | **PASS** 18/18 | `docs/phase3-3-tests-static.txt` |
| `tests/catalogue-visibility.test.ts` | **PASS** 9/9 | `docs/phase3-3-tests-visibility.txt` |
| `pnpm test:order-notifications` | **PASS** 4/4 | Includes settle idempotency / mailer failure leaves paid | `docs/phase3-3-tests-notifications.txt` |
| `pnpm test:seo` / `test:customer-argon2` | **PASS** | `docs/phase3-3-seo.txt`, `docs/phase3-3-argon2.txt` |
| `pnpm test:payments` | **TIMEOUT 90s** — **not passing** | `docs/phase3-3-payments.txt` (`TIMEOUT:90s`); known seed/sample hang class |
| `pnpm test:customers` | **NOT RUN** this phase (prior hang risk) | — |
| `pnpm build` | **PASS** | `docs/phase3-3-next-build.txt` |
| `pnpm cf:build` | **PASS** | `docs/phase3-3-cf-build.txt` |

Settlement vs invalidation: `lib/payments/service.ts` still has no `next/cache` import; order-notification tests prove paid persists when mailer fails; invalidation is no longer on the confirm/webhook return path at all.

---

## 7. Vercel compatibility assessment

**Compatible.** Tag-only `revalidateTag(..., "max")` remains the catalogue invalidation path used on admin + placeOrder + fulfilment. Removing path revalidation does not break Vercel; dynamic order routes still read Mongo on each request. No Vercel-specific APIs removed.

---

## 8. Cloudflare compatibility assessment

**Improved.** Payment confirm and webhook no longer schedule `revalidatePath` work on settle. Catalogue mutations that matter (stock reserve / cancel restore) use the established tag-only SWR pattern. OpenNext/Windows build still succeeds locally.

---

## 9. Remaining risks

1. **`releaseHold` still does not expire the catalogue tag** — expired unpaid orders restore stock; shop may show stale stock until `cacheLife("minutes")` elapses or another tag expiry runs. Documented; not fixed here (would need a careful hook after reconcile without hanging).
2. **`pnpm test:payments` still times out** in this environment — cannot use it as green evidence.
3. **Preview invalidation experiment** still contains `revalidatePath` by design — keep off production traffic.
4. **Brief catalogue staleness** after placeOrder/cancel is intentional SWR (`"max"`) — same as admin product saves.
5. **No preview deploy** this phase — CF hang fix not live-verified on Workers yet.

---

## Explicitly not performed

- Preview or production deploy  
- DNS / secrets / production data changes  
- Razorpay payments or Resend emails  
- Settlement / signature / idempotency / stock algorithm changes  

**Stopped.** Awaiting approval before the next phase.
