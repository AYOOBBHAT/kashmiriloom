# Phase 3.1 — Customer order history paid-order report

**Date:** 2026-11-12  
**Authorized order:** `KL-BQMBRR66XT5RGTPT`  
**Environment:** preview Worker `kashmiriloom-preview` + Atlas DB `kashmiriloom-preview`  
**Worker version:** `2ca585b1-20e9-414e-9c5c-bd5554338a25` (100%)  
**Overall status:** **STOPPED — pre-payment checks failed. No payment created.**

Evidence artefact: `docs/phase3-1-paid-history-precheck.json`

---

## 1. Pre-payment checks

| Check | Result | Evidence |
| --- | --- | --- |
| Order exists in `kashmiriloom-preview` | **PASS** | `order_exists` |
| `customerId` populated (intended staging buyer) | **PASS** | prefix `6af588ac` (matches Stage B prep) |
| Still unpaid / not settled | **PASS** | `paymentStatus: pending`, no `razorpayPaymentId` |
| Stock reservation still valid | **FAIL** | `paymentExpiresAt: 2026-11-12T10:06:46.092Z` — hold **expired** (`holdOpen: false`); fulfilment still `pending` |
| Razorpay order ID present on app order | **FAIL** | `razorpayOrderId` is **null** — no existing Orders API order to pay |
| Razorpay order ID + amount match app order | **FAIL** | Cannot verify — no Razorpay order ID on the application order |
| Razorpay credentials Test Mode only | **PASS** | `RAZORPAY_MODE=test`, key prefix `rzp_test`, key length 23 |
| Preview Worker + staging DB | **PASS** | DB `kashmiriloom-preview`; APP host `kashmiriloom-preview.kashmiriloom.workers.dev`; Worker `2ca585b1-…` |

### Order snapshot (before any payment action)

| Field | Value |
| --- | --- |
| Reference | `KL-BQMBRR66XT5RGTPT` |
| Payment status | `pending` |
| Fulfilment status | `pending` |
| Total | `8600000` paise |
| Customer ID prefix | `6af588ac` |
| Razorpay order ID | **none** |
| Razorpay payment ID | **none** |
| Hold expiry | `2026-11-12T10:06:46.092Z` (expired) |
| Line | Nishat Kani Shawl × 1 · SKU `KL-SAMPLE-NISHAT` · slug `nishat` |
| Product stock at check | `7` (read-only; not mutated) |

---

## 2. Payment execution

**Not run.**

Per authorization: *If any check fails, STOP. Do not create a replacement order or payment.*

Therefore this run did **not**:

- call `prepareTestPayment` / create a Razorpay Orders API order
- open Standard Checkout
- create a Payment Link
- create a replacement application order
- extend or renew the unpaid hold
- mark the order paid
- change stock or customer records

| Item | Status |
| --- | --- |
| Razorpay order ID | **N/A — not created** |
| Razorpay payment ID | **N/A — not created** |
| Application status before | `pending` |
| Application status after | `pending` (unchanged) |

---

## 3. Post-payment verification

All post-payment checks are **NOT RUN** because no payment was initiated.

| # | Check | Result |
| --- | --- | --- |
| 1 | Razorpay payment captured | **NOT RUN** |
| 2 | Signature verification succeeds | **NOT RUN** |
| 3 | Application order → `paid` | **NOT RUN** |
| 4 | Retains correct `customerId` | **NOT RUN** |
| 5 | Appears in customer order history | **NOT RUN** |
| 6 | Detail shows correct items/amounts | **NOT RUN** |
| 7 | Visible after logout/login | **NOT RUN** |
| 8 | Different customer denied | **NOT RUN** |
| 9 | Guest access hides customer PII | **NOT RUN** |
| 10 | Payment confirmation email delivered | **NOT RUN** |
| 11 | Duplicate webhook: no second email / no stock decrement | **NOT RUN** |
| — | Stock verification after payment | **NOT RUN** |

---

## 4. Boundaries observed

- Staging DB only: `kashmiriloom-preview`
- Razorpay Test Mode credentials confirmed; no live keys used
- No production DB writes
- No production payment
- No DNS / Vercel / cutover
- No deployment
- No additional or replacement payments/orders

---

## 5. Limitations / failures / required follow-up

**Root cause of stop:** the Stage B unpaid owned order `KL-BQMBRR66XT5RGTPT` no longer has a valid unpaid hold, and it never received a Razorpay Orders API `order_…` id. Standard Checkout cannot be completed against “the existing Razorpay order” because none exists, and renewing the hold or creating a Razorpay order / replacement app order was explicitly out of scope for this authorization.

**What further authorization would need to allow (choose one path):**

1. **Renew hold + create one Razorpay Orders API order** on the same application reference `KL-BQMBRR66XT5RGTPT` (without creating a new app order), then one Test Mode Standard Checkout; or  
2. **Create one new unpaid owned checkout** for the same staging buyer and authorize payment against that new reference.

Until that authorization is granted, paid customer-history acceptance remains blocked.

---

## 6. Pass/fail summary

| Gate | Status |
| --- | --- |
| Pre-payment checks (all mandatory) | **FAIL** (3 failures) |
| Exactly one Test Mode Standard Checkout | **NOT RUN** |
| Customer history + auth + email + webhook suite | **NOT RUN** |
| Report delivered | **PASS** (this document) |

**Stopped after pre-payment failure. No further phase work performed.**
