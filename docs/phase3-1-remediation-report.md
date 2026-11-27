# Phase 3.1 — Remediation Report

**Date:** 2026-11-12  
**Scope:** Stage A (payment confirmation email), Stage B (customer history test prep), Stage C (product-detail cache test correction), preview email verification  
**Environment:** `kashmiriloom-preview` Worker + Atlas DB `kashmiriloom-preview` only  
**Preview Worker (current):** `2ca585b1-20e9-414e-9c5c-bd5554338a25` (100%, deployed 2026-11-12T10:32:05Z)  
**Production / DNS / live Razorpay / manual paid marks:** untouched.

---

## Files changed

| Path | Change |
| --- | --- |
| `lib/models/order-notification.ts` | New outbox model (`OrderNotification`) with unique `key` and `(publicReference, type)` |
| `lib/orders/order-mailer.ts` | Resend order-paid mailer (separate from password-reset mailer) |
| `lib/orders/paid-notification.ts` | Enqueue + attempt + retry helpers; never throws into settlement |
| `lib/payments/service.ts` | After verified `paid` transition (and already-paid settle path), call `notifyOrderPaid` |
| `app/(store)/products/[slug]/page.tsx` | Removed sample `generateStaticParams` (preview product-detail Suspense fix) |
| `app/api/preview/invalidation-experiment/route.ts` | Mutate rendered `name` (+ `restore` mode); tag invalidation unchanged |
| `scripts/prepare-preview-staging-db.mjs` | Skip cloning `ordernotifications` |
| `scripts/phase31-cache-probe.mjs` | Measure `name` marker on shop / detail / collection; restore name + shortDescription |
| `scripts/phase31-customer-history-prep.mjs` | Staging readiness harness (no payment) |
| `scripts/phase31-clean-probe-markers.mjs` | Staging cleanup for leftover probe markers |
| `scripts/phase31-verify-nishat-restore.mjs` | Staging restore verification |
| `scripts/phase31-email-verify.mjs` | Authorized preview email / outbox / Resend / webhook idempotency harness |
| `tests/order-notifications.test.ts` | Idempotency, retry, settlement non-blocking |
| `tests/payments.test.ts` | Cleanup `OrderNotification` rows |
| `package.json` | `test:order-notifications` script |
| `docs/phase3-1-customer-history-prep.json` | Stage B evidence |
| `docs/phase3-1-cache-probe.json` | Stage C evidence |
| `docs/phase3-1-email-verify.json` | Preview email verification evidence (16/16) |

Password-reset path (`lib/customers/resend.ts`, `requestPasswordReset`) was **not** modified. Harness confirmed `createResendMailer` export still present.

---

## Email architecture and idempotency design

1. **Trigger:** `settlePayment` in `lib/payments/service.ts` after a verified Mongo update to `paymentStatus: "paid"` (also on already-paid settle re-entry for missed outbox rows).
2. **Recipient:** `order.contact.email` (normalized); not a separate profile lookup.
3. **Content:** reference, line name × qty with line totals, order total, environment URL from `readAppUrl()` → `{APP_URL}/orders/{reference}`.
4. **Outbox:** collection `ordernotifications`, unique key `{publicReference}:order.paid`.
5. **Idempotency:** duplicate key on enqueue; delivery skips when `status === "sent"`.
6. **Failure / retry:** failed sends set `status: "failed"`, redacted `lastError`, `nextAttemptAt` (+15m), `attempts` capped at 8; `retryDueOrderPaidNotifications()` for ops/scripts.
7. **Non-blocking:** `notifyOrderPaid` catches all errors; settlement return value depends only on paid persistence.
8. **Secrets / PII in logs:** logs reference + redacted error only (no recipient, no API keys).
9. **Mailer split:** `createOrderPaidMailer()` vs existing `createResendMailer()` for resets.

```text
webhook/confirm → settlePayment (verified paid)
               → notifyOrderPaid
                    → enqueue (unique key)
                    → attempt Resend
                         → sent | failed(+retry schedule) | unconfigured
```

---

## Tests executed

| Test | Command / artefact | Result |
| --- | --- | --- |
| Order notification unit suite | `pnpm test:order-notifications` | **4/4 PASS** |
| Customer history prep (staging) | `scripts/phase31-customer-history-prep.mjs` → `docs/phase3-1-customer-history-prep.json` | **17/17 PASS** |
| Cache name-marker probe (staging) | `scripts/phase31-cache-probe.mjs` → `docs/phase3-1-cache-probe.json` | Shop/collection **PASS**; product detail was **FAIL** then fixed (see Cache) |
| Staging restore verify | `phase31-clean-probe-markers.mjs` + `phase31-verify-nishat-restore.mjs` | name restored, markers cleared, `active: true` |
| Preview email verification | `scripts/phase31-email-verify.mjs` → `docs/phase3-1-email-verify.json` | **16/16 PASS** |
| Full `pnpm test:payments` | Seed DB `kashmiriloom` sample `KL-SAMPLE-NISHAT` is `active: false` | **BLOCKED** (suite `before` fails). Not modified. Covered settle+notify via `test:order-notifications`. |

No Razorpay payment created. No order manually marked paid. No production deploy. No DNS changes. No customer or stock record changes.

---

## Email delivery evidence

| Check | Status | Notes |
| --- | --- | --- |
| Preview Worker version | **PASS** | `2ca585b1-20e9-414e-9c5c-bd5554338a25` at 100% |
| Outbox enqueue on paid order | **PASS** | Key `KL-PBVCXYJSL847GY2X:order.paid`; duplicate enqueue `created: false` |
| Forced failure then retry | **PASS** | First attempt failed (no Resend); due retry sent once |
| Live Resend to designated recipient | **PASS** | Project mailbox `EMAIL_FROM` · domain `kashmiriloom.com` · hash `b357d981a1fe` (same Phase 2F inbox). Order contact differed; harness forced `to` to designated recipient only. |
| Resend delivery status | **PASS** | `last_event` / status = `sent` (provider message id stored on outbox) |
| Single send despite repeats | **PASS** | `realSendCalls === 1` after skip / retry-after-success / `notifyOrderPaid` repeat |
| Duplicate webhook event | **PASS** | First `payment.captured` → 200 `duplicate: false`, notify skipped (already sent); second same `eventId` → 200 `duplicate: true`; still one send |
| Password-reset mailer preserved | **PASS** | `createResendMailer` intact; reset path untouched |

Evidence: `docs/phase3-1-email-verify.json`.

---

## Customer order history test readiness

Prepared unpaid owned staging order:

- **Reference:** `KL-BQMBRR66XT5RGTPT`
- **Evidence:** `docs/phase3-1-customer-history-prep.json` (17/17)

| Requirement | Result |
| --- | --- |
| Authenticated checkout stores `customerId` | **PASS** |
| Body `customerId` ignored (guest path) | **PASS** (`KL-XJZ5AHCVDL6WHM4S`) |
| Appears in owner history / detail | **PASS** |
| Other customer denied | **PASS** |
| Guest PII hidden without view cookie; visible with cookie | **PASS** |
| Detail after logout/login session cycle | **PASS** |
| **Paid** order in `/account/orders` | **BLOCKED** — needs separate approval for one Razorpay TEST payment against `KL-BQMBRR66XT5RGTPT` (or a new owned checkout). Not run. |

---

## Cache test results

Corrected measured field: product **`name`** (rendered on `/shop` cards, collection cards, and product `<h1>`).

| Surface | Result | Evidence |
| --- | --- | --- |
| `/shop` reflects name marker | **PASS** | marker probe |
| `/collections/kani` reflects name marker | **PASS** | same |
| `/products/nishat` reflects name marker | **PASS** (after fix) | Removed sample `generateStaticParams`; KV incremental cache purged; redeployed to `2ca585b1-…` |
| Restore staging name / shortDescription | **PASS** | nishat restored / `active: true` |

---

## Remaining blockers

1. **Approved Razorpay TEST payment** for `KL-BQMBRR66XT5RGTPT` to close paid account-history acceptance.
2. Seed-DB payments suite currently blocked by inactive `KL-SAMPLE-NISHAT` on DB `kashmiriloom` — do not “fix” by writing production catalogue without a separate change request.
3. Privacy copy still describes Resend as reset-only; update when order mail is considered customer-facing on preview.
4. **Do not** start production deployment preparation until paid account-history gate clears (and any remaining product policy reviews).

---

## Recommended next action

1. Approve **one** Razorpay TEST payment for `KL-BQMBRR66XT5RGTPT`; re-check `/account/orders` after logout/login.
2. Update privacy copy for order-confirmation email once product accepts preview behaviour.
3. **Do not** deploy production or change DNS until those gates clear.
