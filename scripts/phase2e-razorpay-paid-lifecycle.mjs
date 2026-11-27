/**
 * Full Razorpay TEST paid lifecycle against staging Mongo only.
 * Never prints secrets.
 */
import crypto, { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function load(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[t.slice(0, i).trim()] ??= v;
  }
}
load("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars");
process.env.PREVIEW_STAGING_GUARD = "1";
process.env.RAZORPAY_MODE = "test";

const dbName = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(process.env.MONGODB_URI || "")?.[1];
if (dbName !== "kashmiriloom-preview") {
  console.error(JSON.stringify({ ok: false, error: "refusing non-staging", dbName }));
  process.exit(1);
}

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const { isPlaceholderRazorpayCredential, readTestCheckoutConfig } = await import("@/lib/payments/config");
const { createGuestOrder } = await import("@/lib/orders/create");
const { prepareTestPayment, confirmTestPayment, receiveWebhook, reconcileUnpaidOrder } = await import(
  "@/lib/payments/service"
);
const { livePaymentGateway } = await import("@/lib/payments/razorpay");
const { paymentSignature, webhookSignature } = await import("@/lib/payments/signature");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
const { Order } = await import("@/lib/models/order");

const keyId = (process.env.RAZORPAY_KEY_ID || "").trim();
const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();

const cfg = readTestCheckoutConfig();
record("razorpay_test_config_ok", cfg.ok === true && !isPlaceholderRazorpayCredential(keyId, keySecret), {
  mode: process.env.RAZORPAY_MODE,
  keyIdPrefix: keyId.slice(0, 8),
  keyIdLen: keyId.length,
  secretLen: keySecret.length,
  placeholder: isPlaceholderRazorpayCredential(keyId, keySecret),
  configOk: cfg.ok,
});
if (!cfg.ok) {
  writeFileSync(path.join(root, "docs", "phase2e-razorpay-paid-lifecycle.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}

await connectToDatabase();
const slug = "nishat";
let product = await Product.findOne({ slug }).select("slug stockQuantity pricePaise active status").lean();
if (!product?.active || product.status === "archived") {
  await Product.updateOne({ slug }, { $set: { active: true, status: "active" } });
  product = await Product.findOne({ slug }).select("slug stockQuantity pricePaise active status").lean();
}
record("product_ready", Boolean(product?.active), {
  stock: product?.stockQuantity,
  pricePaise: product?.pricePaise,
  status: product?.status,
});

const stockBefore = product.stockQuantity;
const created = await createGuestOrder(
  {
    idempotencyKey: crypto.randomUUID(),
    lines: [{ slug, quantity: 1 }],
    contact: {
      name: "Phase Two E Pay",
      email: `phase2e.pay.${Date.now()}@example.com`,
      phone: "9876543210",
    },
    address: {
      line1: "1 Staging Lane",
      line2: "",
      city: "Srinagar",
      state: "Jammu and Kashmir",
      postalCode: "190001",
      country: "IN",
    },
  },
  {},
);
record("unpaid_order_created", Boolean(created.ok), created.ok ? { reference: created.reference } : { message: created.message });
if (!created.ok) {
  await disconnectDatabase();
  writeFileSync(path.join(root, "docs", "phase2e-razorpay-paid-lifecycle.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}
const reference = created.reference;
const afterCreate = await Order.findOne({ publicReference: reference }).lean();
const stockAfterCreate = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
record("stock_reserved", stockAfterCreate === stockBefore - 1, {
  stockBefore,
  stockAfterCreate,
  paymentStatus: afterCreate?.paymentStatus,
  totalPaise: afterCreate?.totalPaise,
  currency: afterCreate?.currency,
});

const gateway = livePaymentGateway();
const prepared = await prepareTestPayment(reference, gateway);
record(
  "razorpay_order_created",
  Boolean(prepared.ok && !prepared.alreadyPaid && prepared.orderId?.startsWith("order_")),
  prepared.ok && !prepared.alreadyPaid
    ? {
        orderIdPrefix: prepared.orderId.slice(0, 12),
        amount: prepared.amount,
        currency: prepared.currency,
        keyIdPrefix: prepared.keyId.slice(0, 8),
      }
    : { ok: prepared.ok, message: prepared.ok ? undefined : prepared.message },
);
if (!prepared.ok || prepared.alreadyPaid) {
  await disconnectDatabase();
  writeFileSync(path.join(root, "docs", "phase2e-razorpay-paid-lifecycle.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}

const orderId = prepared.orderId;
const amount = prepared.amount;

async function createTestCardPayment() {
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/payments/create/json", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount,
      currency: "INR",
      order_id: orderId,
      email: `phase2e.pay.${Date.now()}@example.com`,
      contact: "9999999999",
      method: "card",
      card: {
        number: "4111111111111111",
        expiry_month: "12",
        expiry_year: "30",
        cvv: "123",
        name: "Phase Two E",
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const payAttempt = await createTestCardPayment();
const paymentId = typeof payAttempt.body.id === "string" ? payAttempt.body.id : null;
const paymentStatus = payAttempt.body.status || null;
record("test_payment_created", Boolean(paymentId?.startsWith("pay_")), {
  httpStatus: payAttempt.status,
  paymentIdPrefix: paymentId ? paymentId.slice(0, 10) : null,
  paymentStatus,
  errorCode: payAttempt.body.error?.code || null,
  errorDescription: payAttempt.body.error?.description || null,
});

// If payment is authorized but not captured, try capture
let finalPaymentId = paymentId;
let finalStatus = paymentStatus;
if (paymentId && paymentStatus === "authorized") {
  try {
    const captured = await gateway.capturePayment(paymentId, amount);
    finalStatus = captured.status;
    finalPaymentId = captured.id;
    record("test_payment_captured", captured.status === "captured", { status: captured.status });
  } catch (error) {
    record("test_payment_captured", false, {
      error: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120),
    });
  }
} else if (paymentId && paymentStatus === "captured") {
  record("test_payment_captured", true, { status: paymentStatus, note: "already captured" });
}

// Bad signature rejected
const badConfirm = await confirmTestPayment(reference, finalPaymentId || "pay_BadSignatureTest0001", "a".repeat(64), gateway);
record("confirm_bad_signature_rejected", badConfirm.ok === false, { message: badConfirm.message });

// Confirm with valid signature
if (finalPaymentId && (finalStatus === "captured" || paymentStatus === "captured")) {
  const sig = paymentSignature(orderId, finalPaymentId, keySecret);
  const confirmed = await confirmTestPayment(reference, finalPaymentId, sig, gateway);
  const paid = await Order.findOne({ publicReference: reference }).lean();
  const stockAfterPaid = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
  record("confirm_marks_paid", Boolean(confirmed.ok && paid?.paymentStatus === "paid"), {
    confirmOk: confirmed.ok,
    paymentStatus: paid?.paymentStatus,
    razorpayPaymentIdPrefix: paid?.razorpayPaymentId ? String(paid.razorpayPaymentId).slice(0, 10) : null,
    stockAfterPaid,
    stockUnchangedFromReserve: stockAfterPaid === stockAfterCreate,
  });

  // Duplicate confirm
  const confirmed2 = await confirmTestPayment(reference, finalPaymentId, sig, gateway);
  const stockAfterDupConfirm = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
  record("duplicate_confirm_idempotent", Boolean(confirmed2.ok && stockAfterDupConfirm === stockAfterPaid), {
    confirmOk: confirmed2.ok,
    stockAfterDupConfirm,
  });

  // Signed webhook (and duplicate)
  if (webhookSecret.length >= 8) {
    const eventId = `evt_p2e_${randomBytes(10).toString("hex")}`;
    const raw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: finalPaymentId,
            order_id: orderId,
            status: "captured",
            amount,
            currency: "INR",
          },
        },
      },
    });
    const sigWh = webhookSignature(raw, webhookSecret);
    const first = await receiveWebhook({ rawBody: raw, signature: sigWh, eventId }, gateway);
    const second = await receiveWebhook({ rawBody: raw, signature: sigWh, eventId }, gateway);
    const afterWh = await Order.findOne({ publicReference: reference }).lean();
    const stockAfterWh = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
    record("signed_webhook_accepted", first.status === 200, { status: first.status, duplicate: first.duplicate });
    record("duplicate_webhook_idempotent", second.status === 200 && second.duplicate === true, {
      status: second.status,
      duplicate: second.duplicate,
      paymentStatus: afterWh?.paymentStatus,
      stockAfterWh,
      noExtraStockDeduction: stockAfterWh === stockAfterPaid,
    });
  } else {
    record("signed_webhook_accepted", false, { error: "missing webhook secret" });
    record("duplicate_webhook_idempotent", false, { error: "missing webhook secret" });
  }
} else {
  record("confirm_marks_paid", false, { error: "no captured payment", paymentStatus: finalStatus });
  record("duplicate_confirm_idempotent", false, { error: "skipped" });
  record("signed_webhook_accepted", false, { error: "skipped" });
  record("duplicate_webhook_idempotent", false, { error: "skipped" });
}

// Failed payment path on a fresh unpaid order
{
  const stockFailBefore = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
  const failOrder = await createGuestOrder(
    {
      idempotencyKey: crypto.randomUUID(),
      lines: [{ slug, quantity: 1 }],
      contact: {
        name: "Phase Two E Fail",
        email: `phase2e.fail.${Date.now()}@example.com`,
        phone: "9876543210",
      },
      address: {
        line1: "1 Staging Lane",
        line2: "",
        city: "Srinagar",
        state: "Jammu and Kashmir",
        postalCode: "190001",
        country: "IN",
      },
    },
    {},
  );
  if (failOrder.ok) {
    const prep = await prepareTestPayment(failOrder.reference, gateway);
    const failPay = await confirmTestPayment(failOrder.reference, "pay_FailedPathTest000001", "b".repeat(64), gateway);
    const doc = await Order.findOne({ publicReference: failOrder.reference }).lean();
    const stockFailAfter = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
    record("failed_payment_stays_unpaid", failPay.ok === false && doc?.paymentStatus !== "paid", {
      paymentStatus: doc?.paymentStatus,
      prepOk: prep.ok,
      stockFailBefore,
      stockFailAfter,
    });
  } else {
    record("failed_payment_stays_unpaid", false, { error: failOrder.message });
  }
}

// Abandoned / reservation expiry
{
  const abandon = await createGuestOrder(
    {
      idempotencyKey: crypto.randomUUID(),
      lines: [{ slug, quantity: 1 }],
      contact: {
        name: "Phase Two E Abandon",
        email: `phase2e.abandon.${Date.now()}@example.com`,
        phone: "9876543210",
      },
      address: {
        line1: "1 Staging Lane",
        line2: "",
        city: "Srinagar",
        state: "Jammu and Kashmir",
        postalCode: "190001",
        country: "IN",
      },
    },
    {},
  );
  if (abandon.ok) {
    const stockAbandonBefore = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
    await Order.updateOne(
      { publicReference: abandon.reference },
      { $set: { paymentExpiresAt: new Date(Date.now() - 60_000) } },
    );
    await reconcileUnpaidOrder(abandon.reference, gateway, Date.now());
    const doc = await Order.findOne({ publicReference: abandon.reference }).lean();
    const stockAbandonAfter = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
    record("abandoned_reservation_expires", doc?.paymentStatus === "expired" || doc?.fulfilmentStatus === "cancelled", {
      paymentStatus: doc?.paymentStatus,
      fulfilmentStatus: doc?.fulfilmentStatus,
      stockAbandonBefore,
      stockAbandonAfter,
      stockRestored: stockAbandonAfter === stockAbandonBefore + 1 || stockAbandonAfter > stockAbandonBefore,
    });
  } else {
    record("abandoned_reservation_expires", false, { error: abandon.message });
  }
}

await disconnectDatabase();
const summary = {
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  reference,
  results,
};
writeFileSync(path.join(root, "docs", "phase2e-razorpay-paid-lifecycle.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, reference }, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
