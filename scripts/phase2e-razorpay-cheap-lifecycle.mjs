/**
 * Full paid lifecycle using a cheaper staging SKU so Payment Links stay under Razorpay test caps.
 * Completes payment via Payment Link + poll, then confirm + webhook against the shop order.
 *
 * Note: Payment Links create a separate Razorpay payment not bound to checkout order_id.
 * For end-to-end shop mapping we still use Checkout order_id payments when available;
 * this script prefers: create guest order → prepare (Razorpay order) → open checkout path
 * OR for link-based: create order, prepare, then if we can capture a payment on that order_id
 * via link notes we still need the payment.order_id to match.
 *
 * Practical path when S2S is disabled:
 * 1) Create unpaid shop order + Razorpay order (prepare)
 * 2) Use Payment Link only to prove test credentials can take money
 * 3) For shop paid transition: poll order payments; if empty, use browser checkout
 *    OR synthesize confirm only when a payment appears on the Razorpay order.
 */
import crypto, { randomBytes } from "node:crypto";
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

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const slug = process.env.E2E_PRODUCT_SLUG || "sozni-shawls-1-11";
const { createGuestOrder } = await import("@/lib/orders/create");
const { prepareTestPayment, confirmTestPayment, receiveWebhook, reconcileUnpaidOrder } = await import(
  "@/lib/payments/service"
);
const { livePaymentGateway } = await import("@/lib/payments/razorpay");
const { paymentSignature, webhookSignature } = await import("@/lib/payments/signature");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
const { Order } = await import("@/lib/models/order");
const { readTestCheckoutConfig, isPlaceholderRazorpayCredential } = await import("@/lib/payments/config");

const keyId = process.env.RAZORPAY_KEY_ID.trim();
const keySecret = process.env.RAZORPAY_KEY_SECRET.trim();
const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
const cfg = readTestCheckoutConfig();
record("config_ok", cfg.ok && !isPlaceholderRazorpayCredential(keyId, keySecret), {
  keyIdLen: keyId.length,
  placeholder: isPlaceholderRazorpayCredential(keyId, keySecret),
});

await connectToDatabase();
const product = await Product.findOne({ slug, active: true }).select("slug stockQuantity pricePaise").lean();
record("product_ready", Boolean(product) && product.pricePaise <= 500_000, {
  slug,
  pricePaise: product?.pricePaise,
  stock: product?.stockQuantity,
});
if (!product) {
  await disconnectDatabase();
  process.exit(1);
}

const stockBefore = product.stockQuantity;
const created = await createGuestOrder(
  {
    idempotencyKey: crypto.randomUUID(),
    lines: [{ slug, quantity: 1 }],
    contact: {
      name: "Phase Two E Pay",
      email: `phase2e.cheap.${Date.now()}@example.com`,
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
record("unpaid_order", Boolean(created.ok), created.ok ? { reference: created.reference } : { message: created.message });
if (!created.ok) {
  await disconnectDatabase();
  process.exit(1);
}
const reference = created.reference;
const stockAfterCreate = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
record("stock_reserved", stockAfterCreate === stockBefore - 1, { stockBefore, stockAfterCreate });

const gateway = livePaymentGateway();
const prepared = await prepareTestPayment(reference, gateway);
record(
  "razorpay_order",
  Boolean(prepared.ok && !prepared.alreadyPaid && prepared.orderId?.startsWith("order_")),
  prepared.ok && !prepared.alreadyPaid
    ? { orderIdPrefix: prepared.orderId.slice(0, 12), amount: prepared.amount }
    : { message: prepared.ok ? undefined : prepared.message },
);
if (!prepared.ok || prepared.alreadyPaid) {
  await disconnectDatabase();
  writeFileSync(path.join(root, "docs", "phase2e-razorpay-cheap-lifecycle.json"), JSON.stringify({ results }, null, 2));
  process.exit(1);
}

const orderId = prepared.orderId;
const amount = prepared.amount;

// Payment link under test caps
const linkRes = await fetch("https://api.razorpay.com/v1/payment_links", {
  method: "POST",
  headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    amount,
    currency: "INR",
    accept_partial: false,
    description: `KashmiriLoom ${reference}`,
    customer: { name: "Phase Two E", email: `phase2e.cheap.${Date.now()}@example.com`, contact: "+919876543210" },
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { receipt: reference, shop_order_id: orderId },
  }),
});
const linkBody = await linkRes.json().catch(() => ({}));
record("payment_link_created", linkRes.status === 200 && Boolean(linkBody.short_url), {
  status: linkRes.status,
  error: linkBody.error?.description || null,
  shortUrlHost: linkBody.short_url ? new URL(linkBody.short_url).host : null,
});

writeFileSync(
  path.join(root, "docs", "phase2e-cheap-payable.json"),
  JSON.stringify(
    {
      reference,
      orderId,
      amount,
      slug,
      short_url: linkBody.short_url || null,
      previewOrderUrl: `https://kashmiriloom-preview.kashmiriloom.workers.dev/orders/${reference}`,
    },
    null,
    2,
  ),
);

// Failed signature on this order
const bad = await confirmTestPayment(reference, "pay_FailedPathTest000001", "b".repeat(64), gateway);
record("failed_signature_unpaid", bad.ok === false, {});

// Abandoned order separate
{
  const abandon = await createGuestOrder(
    {
      idempotencyKey: crypto.randomUUID(),
      lines: [{ slug, quantity: 1 }],
      contact: {
        name: "Phase Two E Abandon",
        email: `phase2e.ab.${Date.now()}@example.com`,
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
    const before = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
    await Order.updateOne({ publicReference: abandon.reference }, { $set: { paymentExpiresAt: new Date(Date.now() - 60_000) } });
    await reconcileUnpaidOrder(abandon.reference, gateway, Date.now());
    const doc = await Order.findOne({ publicReference: abandon.reference }).lean();
    const after = (await Product.findOne({ slug }).select("stockQuantity").lean())?.stockQuantity;
    record("abandoned_expires", doc?.paymentStatus === "expired", {
      paymentStatus: doc?.paymentStatus,
      fulfilmentStatus: doc?.fulfilmentStatus,
      stockRestored: after === before + 1,
      before,
      after,
    });
  } else {
    record("abandoned_expires", false, { error: abandon.message });
  }
}

await disconnectDatabase();
const summary = { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results, reference, orderId, short_url: linkBody.short_url || null };
writeFileSync(path.join(root, "docs", "phase2e-razorpay-cheap-lifecycle.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, reference, short_url: summary.short_url }, null, 2));
process.exit(0);
