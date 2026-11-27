# Phase 3.3.1 — Payment test diagnosis and stock cache freshness

**Date:** 2026-11-12  
**Status:** Complete (local only)  
**Constraints observed:** No deploy, payment, production data writes, DNS, or production email.

Evidence: `docs/phase3-3-1-payments-diag.json`, `docs/phase3-3-1-payments.txt`, `docs/phase3-3-1-customers.txt`, and related build/test artefacts below.

---

## Objective A — Payment test diagnosis

### Exact failures (Phase 3.3 `docs/phase3-3-payments.txt`)

All **17** tests under `test checkout payments` reported ✖ in ~2.1s, then the process sat until the **90s outer timeout**.

Representative names (all failed identically via suite setup):

- rejects a checkout signature…
- rejects an invalid webhook signature…
- … (entire suite)
- leaves the order unpaid when the payment check times out

### Root cause

| Layer | Finding |
| --- | --- |
| Assertion | `tests/payments.test.ts` `before` required `KL-SAMPLE-NISHAT.active === true` |
| Environment | Seed DB `kashmiriloom` has `KL-SAMPLE-NISHAT` with **`active: false`**, stock `4` (`docs/phase3-3-1-payments-diag.json`) |
| Interference | Tests share one Mongo connection and a sentinel product; they do **not** share order fixtures across cases (`beforeEach` cleans `KL-P5B-PAY`) |
| Timeout phase | **Teardown / open handle**, not slow tests: `before` threw → suite aborted → `after` still asserted `active === true` → **`disconnectDatabase()` never ran** → Node kept the Mongo client open until the outer kill |

`tests/payment-cache-invalidation.test.ts` was **not** the cause (static source contracts; already green).

Same sentinel/`after` disconnect bug existed in `tests/customers.test.ts`.

### Fix (harness only)

- Treat `KL-SAMPLE-NISHAT` as an optional-active **stock sentinel**: snapshot `{ active, stockQuantity }`; assert unchanged after the suite.
- Do **not** require `active: true`.
- Always `disconnectDatabase()` in `after` `finally`.

No settlement, signature, webhook idempotency, or stock algorithm changes for silencing.

### Smallest independent confirmation

After the harness fix, full `pnpm test:payments` → **17/17 PASS** in ~25s (`docs/phase3-3-1-payments.txt`).

---

## Objective B — Stock restoration cache freshness

### Callers of `releaseHold`

Only `reconcileUnpaidOrder` in `lib/payments/service.ts`:

1. Hold ended and **no** `razorpayOrderId` → `releaseHold`
2. Hold ended, gateway listed payments, none captured/authorized/created → `releaseHold`

Stock restore updates `Product.stockQuantity`, which backs `"use cache"` catalogue reads tagged `catalogue` on `/shop`, collections, and product detail (`lib/products/repository.ts`, etc.). Without tag expiry, restored stock can stay stale until `cacheLife("minutes")`.

### Change

In `releaseHold`, after a **successful** `releaseInSession` (`restoredStock === true`):

- Dynamically import `expirePublicCatalogue()` and call it (tag-only `revalidateTag("catalogue", "max")`).
- **No** call when the order was not releasable (`restoredStock === false`).
- **No** `revalidatePath`.
- Stock restore / order expired+cancelled transitions unchanged.
- Cache API failures are logged and swallowed so they cannot undo a committed restore (unit tests lack resolvable `next/cache` — expected log line once on expiry path).

---

## Changes made

| Path | Change |
| --- | --- |
| `lib/payments/service.ts` | `releaseInSession` → `boolean`; expire catalogue after successful restore |
| `tests/payments.test.ts` | Sentinel + `finally` disconnect |
| `tests/customers.test.ts` | Same harness fix |
| `tests/payment-cache-invalidation.test.ts` | Assert releaseHold catalogue-expiry contract |

---

## Objective C — Regression results

| Check | Result | Evidence |
| --- | --- | --- |
| `pnpm test:payments` | **PASS 17/17** | `docs/phase3-3-1-payments.txt` |
| Duplicate webhook / fail / confirm twice / hold expiry / stock restore | Covered in suite above | same |
| Catalogue expiry after restore | Invoked; unit env logs module miss then continues | line in payments log |
| `pnpm test:order-notifications` | **PASS 4/4** | `docs/phase3-3-1-notifications.txt` |
| `tests/payment-cache-invalidation.test.ts` | **PASS 6/6** | `docs/phase3-3-1-cache-tests.txt` |
| `tests/catalogue-visibility.test.ts` | **PASS 9/9** | `docs/phase3-3-1-visibility.txt` |
| `pnpm test:seo` / `test:collections` | **PASS** | `docs/phase3-3-1-seo.txt`, `docs/phase3-3-1-collections.txt` |
| `pnpm test:customers` | **PASS** (exit 0 after harness fix) | `docs/phase3-3-1-customers.txt` |
| `tsc --noEmit` | **PASS** | `docs/phase3-3-1-tsc.txt` |
| Scoped ESLint | **PASS** | `docs/phase3-3-1-eslint.txt` |
| `pnpm build` | **PASS** | `docs/phase3-3-1-next-build.txt` |
| `pnpm cf:build` | **PASS** | `docs/phase3-3-1-cf-build.txt` |

Note: payments suite may log Resend `422` when a real `RESEND_API_KEY` is present and order emails use `@example.com` — settlement still succeeds; notification failure is non-blocking by design.

---

## Remaining risks

1. Seed `KL-SAMPLE-NISHAT` remains **inactive** — intentional catalogue state; tests no longer require it active.
2. Unit-test catalogue expiry cannot resolve `next/cache` under the strip-types loader; production Next/OpenNext resolves it. Live Worker verification of tag expiry after hold release still needs a preview deploy (not this phase).
3. Local DOQueueHandler wrangler warnings during build remain known local-dev noise.

---

## Explicitly not performed

- Deploy (preview or production)
- Razorpay payments
- Production DB / DNS / secrets changes
- Production emails

**Stopped.**
