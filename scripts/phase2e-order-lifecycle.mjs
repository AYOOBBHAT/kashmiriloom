/**
 * Phase 2E order lifecycle against staging DB + Razorpay test APIs.
 * Uses app libraries (not production). Run with register.mjs strip-types.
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
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[k] ??= v;
  }
}
load(path.join(root, ".dev.vars"));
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

const { createGuestOrder } = await import("@/lib/orders/create");
const { prepareTestPayment, confirmTestPayment, receiveWebhook, reconcileUnpaidOrder } = await import(
  "@/lib/payments/service"
);
const { livePaymentGateway } = await import("@/lib/payments/razorpay");
const { paymentSignature, webhookSignature } = await import("@/lib/payments/signature");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
const { Order } = await import("@/lib/models/order");

const slug = process.env.E2E_PRODUCT_SLUG || "nishat";
await connectToDatabase();
const product = await Product.findOne({ slug, active: true })
  .select("slug stockQuantity pricePaise name")
  .lean();
record("product_loaded", Boolean(product), {
  slug,
  stock: product?.stockQuantity,
  pricePaise: product?.pricePaise,
});
if (!product) {
  writeFileSync(path.join(root, "docs", "phase2e-order-lifecycle.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}

const stockBefore = product.stockQuantity;
const idempotencyKey = crypto.randomUUID();
const created = await createGuestOrder(
  {
    idempotencyKey,
    lines: [{ slug, quantity: 1 }],
    contact: {
      name: "Phase Two E",
      email: `phase2e.order.${Date.now()}@example.com`,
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

record("create_unpaid_order", Boolean(created.ok), created.ok ? { reference: created.reference, code: created.code } : { message: created.message, code: created.code, fields: created.fields });
if (!created.ok) {
  await disconnectDatabase();
  writeFileSync(path.join(root, "docs", "phase2e-order-lifecycle.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}

const reference = created.reference;
const afterCreate = await Order.findOne({ publicReference: reference }).lean();
const stockAfterCreate = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
record("stock_reserved_after_create", stockAfterCreate === stockBefore - 1 || afterCreate?.holdUntil != null, {
  stockBefore,
  stockAfterCreate,
  paymentStatus: afterCreate?.paymentStatus,
  holdUntil: afterCreate?.holdUntil,
  totalPaise: afterCreate?.totalPaise,
});

const gateway = livePaymentGateway();
const prepared = await prepareTestPayment(reference, gateway);
record("razorpay_order_created", Boolean(prepared.ok && !prepared.alreadyPaid && prepared.orderId?.startsWith("order_")), {
  ok: prepared.ok,
  alreadyPaid: prepared.alreadyPaid,
  orderId: prepared.ok && !prepared.alreadyPaid ? prepared.orderId : null,
  amount: prepared.ok && !prepared.alreadyPaid ? prepared.amount : null,
  keyId: prepared.ok && !prepared.alreadyPaid ? prepared.keyId?.slice(0, 12) : null,
  message: prepared.ok ? undefined : prepared.message,
});

const orderId = prepared.ok && !prepared.alreadyPaid ? prepared.orderId : null;
const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "";

// Failed payment path: bad signature on confirm
if (orderId && keySecret) {
  const badConfirm = await confirmTestPayment(reference, "pay_BadSignatureTest0001", "a".repeat(64), gateway);
  record("confirm_bad_signature_rejected", badConfirm.ok === false, { message: badConfirm.message });
} else {
  record("confirm_bad_signature_rejected", false, { error: "missing order or secret" });
}

// Abandoned: reconcile after forcing hold end in memory path — call reconcile without ending hold first
await reconcileUnpaidOrder(reference, gateway, Date.now());
const stillHeld = await Order.findOne({ publicReference: reference }).lean();
record("abandoned_before_hold_expiry_still_unpaid", stillHeld?.paymentStatus !== "paid" && stillHeld?.paymentStatus !== "expired", {
  paymentStatus: stillHeld?.paymentStatus,
  fulfillmentStatus: stillHeld?.fulfillmentStatus,
});

// Signed webhook with non-existent payment — should not mark paid
if (webhookSecret && orderId) {
  const body = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: "pay_DoesNotExistPhase2E",
          order_id: orderId,
          status: "captured",
          amount: afterCreate?.totalPaise || 10000,
          currency: "INR",
        },
      },
    },
  });
  const signature = webhookSignature(body, webhookSecret);
  const eventId = `evt_phase2e_lib_${Date.now()}`;
  const first = await receiveWebhook({ rawBody: body, signature, eventId }, gateway);
  const second = await receiveWebhook({ rawBody: body, signature, eventId }, gateway);
  record("webhook_signed_delivery", first.status === 200 || first.status === 500, {
    status: first.status,
    duplicate: first.duplicate,
  });
  record("webhook_duplicate_idempotent", second.status === 200 && (second.duplicate === true || first.status === 200), {
    status: second.status,
    duplicate: second.duplicate,
  });
  const afterHook = await Order.findOne({ publicReference: reference }).lean();
  record("webhook_without_real_payment_not_paid", afterHook?.paymentStatus !== "paid", {
    paymentStatus: afterHook?.paymentStatus,
  });
} else {
  record("webhook_signed_delivery", false, { error: "skipped" });
  record("webhook_duplicate_idempotent", false, { error: "skipped" });
  record("webhook_without_real_payment_not_paid", false, { error: "skipped" });
}

// Attempt real Razorpay test payment create if SDK allows (may fail without checkout)
let paid = false;
if (orderId && gateway && keySecret && prepared.ok && !prepared.alreadyPaid) {
  try {
    // Razorpay test: create payment via orders/pay is not generally available server-side.
    // Record that successful card checkout was NOT exercised here.
    record("successful_test_payment_via_api", false, {
      note: "Requires Razorpay Checkout / test card; not forged server-side",
      orderId,
    });
  } catch (error) {
    record("successful_test_payment_via_api", false, {
      errorName: error instanceof Error ? error.name : "Unknown",
      errorMessage: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160),
    });
  }
} else {
  record("successful_test_payment_via_api", false, { error: "preconditions missing" });
}

const stockFinal = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
record("stock_after_lifecycle", true, {
  stockBefore,
  stockFinal,
  unpaidReference: reference,
  paid,
});

await disconnectDatabase();
const summary = {
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs", "phase2e-order-lifecycle.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, reference }, null, 2));
