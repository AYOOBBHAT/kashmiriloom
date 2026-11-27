# Phase 2F — Standard Checkout harness

Tests the **Orders API + Razorpay Standard Checkout** path used by `components/razorpay-checkout.tsx`.

## Historical note (do not reuse for settlement)

A prior Payment Link (`plink_TzATaFA0ZG7p63`) produced capture `pay_TzAsdT…` on **`order_TzATpAjrKT`**, which is **not** the app’s Orders API id `order_TzATZL4ZITFQBm`. That link payment remains a separate Test Mode transaction and must not be attached to `KL-RR6VAW2Z37SRZ5UK`.

## Prepare (no payment created)

```bash
node scripts/phase2f-razorpay-real-checkout.mjs
# or: npm run phase2f:razorpay-real-checkout
```

Reuses `KL-RR6VAW2Z37SRZ5UK` when it is still `pending` with an open hold; otherwise creates a **new unpaid** staging order (still no Payment Link / no auto-pay).

Writes `docs/phase2f-razorpay-manual.json` and `scripts/phase2f-standard-checkout.html`.

## Manual pay (Test Mode only)

1. Open `scripts/phase2f-standard-checkout.html` in a browser **or** the preview order URL from the JSON (may require the order view cookie for the in-app button).
2. Confirm the Razorpay order id shown is exactly `razorpayOrderId` from the JSON.
3. Pay with test card `4111 1111 1111 1111`, any future expiry/CVV.
4. In the Razorpay Dashboard, confirm the capture’s order id matches that Orders API id (not a Payment Link order).

## Verify

```bash
node scripts/phase2f-razorpay-after-manual.mjs
# or: npm run phase2f:razorpay-after-manual
```

Expect `kind: "real_gateway_standard_checkout"` only when the capture is on the expected order, signature settle succeeds, app order is `paid`, payment is `captured`, and duplicate webhook is idempotent.
