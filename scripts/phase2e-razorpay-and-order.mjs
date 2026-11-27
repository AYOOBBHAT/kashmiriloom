/**
 * Razorpay diagnosis + unpaid/paid lifecycle as far as credentials allow.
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
const { livePaymentGateway, toRazorpayError } = await import("@/lib/payments/razorpay");
const { paymentSignature, webhookSignature } = await import("@/lib/payments/signature");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
const { Order } = await import("@/lib/models/order");

const keyId = process.env.RAZORPAY_KEY_ID || "";
const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
record("razorpay_credentials_not_placeholder", !isPlaceholderRazorpayCredential(keyId, keySecret), {
  keyIdLen: keyId.length,
  keyIdIsReplaceMe: keyId === "rzp_test_replace_me",
  secretIsPlaceholder: keySecret.startsWith("replace-with"),
});
const cfg = readTestCheckoutConfig();
record("readTestCheckoutConfig_rejects_placeholders", cfg.ok === false && cfg.code === "unconfigured", {
  ok: cfg.ok,
  code: cfg.ok ? null : cfg.code,
});

await connectToDatabase();
const slug = "nishat";
const product = await Product.findOne({ slug, active: true }).select("slug stockQuantity pricePaise").lean();
record("product_active", Boolean(product), { stock: product?.stockQuantity, pricePaise: product?.pricePaise });
if (!product) {
  writeFileSync(path.join(root, "docs", "phase2e-razorpay-order.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}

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
  writeFileSync(path.join(root, "docs", "phase2e-razorpay-order.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}

const reference = created.reference;
const afterCreate = await Order.findOne({ publicReference: reference }).lean();
const stockAfterCreate = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
record("stock_reserved", stockAfterCreate === stockBefore - 1 || afterCreate?.holdUntil != null, {
  stockBefore,
  stockAfterCreate,
  totalPaise: afterCreate?.totalPaise,
  currency: afterCreate?.currency,
  paymentStatus: afterCreate?.paymentStatus,
});
record("server_side_amount_inr", afterCreate?.currency === "INR" && Number.isSafeInteger(afterCreate?.totalPaise), {
  totalPaise: afterCreate?.totalPaise,
  currency: afterCreate?.currency,
});

const gateway = livePaymentGateway();
record("livePaymentGateway_null_with_placeholders", gateway === null, { gatewayNull: gateway === null });
const prepared = await prepareTestPayment(reference, gateway);
record("prepare_does_not_create_razorpay_order", prepared.ok === false, {
  ok: prepared.ok,
  message: prepared.ok ? undefined : prepared.message,
  alreadyPaid: prepared.ok ? prepared.alreadyPaid : undefined,
});
const afterPrepare = await Order.findOne({ publicReference: reference }).lean();
record("no_razorpay_order_id_mapped", !afterPrepare?.razorpayOrderId, {
  razorpayOrderId: afterPrepare?.razorpayOrderId || null,
  paymentStatus: afterPrepare?.paymentStatus,
});
record("reserved_stock_kept_on_prepare_fail", afterPrepare?.paymentStatus !== "paid", {
  paymentStatus: afterPrepare?.paymentStatus,
  holdUntil: afterPrepare?.holdUntil,
});

// Direct API probe with placeholder creds (document 401) — skip if placeholder rejected already
if (!isPlaceholderRazorpayCredential(keyId, keySecret)) {
  try {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({ amount: afterCreate.totalPaise, currency: "INR", receipt: reference }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    record("razorpay_orders_api", res.status === 200 && Boolean(body.id), {
      status: res.status,
      error: body.error?.description || null,
    });
  } catch (error) {
    record("razorpay_orders_api", false, { error: error instanceof Error ? error.message : String(error) });
  }
} else {
  // Prove raw Basic auth with placeholders still 401 (diagnostic only)
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: afterCreate.totalPaise, currency: "INR", receipt: reference }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  record("razorpay_placeholder_api_401", res.status === 401, {
    status: res.status,
    description: body.error?.description || null,
  });
  record("toRazorpayError_preserves_status", /401|Authentication/i.test(toRazorpayError({ statusCode: 401, error: { description: "Authentication failed" } }).message), {
    message: toRazorpayError({ statusCode: 401, error: { description: "Authentication failed" } }).message,
  });
}

// Webhook signature verification still works with staging webhook secret (no paid transition without real payment)
if (webhookSecret.length >= 8) {
  const raw = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: "pay_phase2e_placeholder",
          order_id: "order_missing",
          status: "captured",
          amount: afterCreate.totalPaise,
          currency: "INR",
        },
      },
    },
  });
  const sig = createHmac("sha256", webhookSecret).update(raw).digest("hex");
  const bad = await receiveWebhook({ rawBody: raw, signature: "a".repeat(64), eventId: `evt_p2e_${randomBytes(8).toString("hex")}` }, null);
  record("webhook_bad_signature_rejected", bad.status === 400, { status: bad.status });
  const goodSigNoGateway = await receiveWebhook(
    { rawBody: raw, signature: sig, eventId: `evt_p2e_${randomBytes(8).toString("hex")}` },
    null,
  );
  record("webhook_signed_but_unconfigured_503", goodSigNoGateway.status === 503, { status: goodSigNoGateway.status });
} else {
  record("webhook_bad_signature_rejected", false, { error: "missing webhook secret" });
  record("webhook_signed_but_unconfigured_503", false, { error: "missing webhook secret" });
}

// Abandoned before expiry still unpaid
await reconcileUnpaidOrder(reference, null, Date.now());
const still = await Order.findOne({ publicReference: reference }).lean();
record("abandoned_before_expiry_unpaid", still?.paymentStatus !== "paid" && still?.paymentStatus !== "expired", {
  paymentStatus: still?.paymentStatus,
});

// Paid lifecycle paths — NOT TESTED without real Razorpay test keys
record("successful_test_payment", false, { status: "NOT_TESTED", reason: "placeholder Razorpay credentials" });
record("signed_webhook_marks_paid", false, { status: "NOT_TESTED", reason: "placeholder Razorpay credentials" });
record("duplicate_webhook_idempotent", false, { status: "NOT_TESTED", reason: "placeholder Razorpay credentials" });
record("failed_payment_path", false, { status: "NOT_TESTED", reason: "placeholder Razorpay credentials" });

await disconnectDatabase();
const summary = { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
writeFileSync(path.join(root, "docs", "phase2e-razorpay-order.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }, null, 2));
process.exit(0);
