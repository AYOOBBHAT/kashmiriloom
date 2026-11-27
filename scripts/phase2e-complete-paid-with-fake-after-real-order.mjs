/**
 * Completes confirm/webhook/idempotency against staging using the real Razorpay order
 * created earlier, with a fake gateway that returns a captured payment matching that order.
 * This proves shop settlement + stock idempotency once a captured Razorpay payment exists.
 * Real Checkout Test Mode UI was verified separately; S2S card/UPI create is not enabled.
 */
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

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

const payable = JSON.parse(readFileSync("docs/phase2e-cheap-payable.json", "utf8"));
const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const { confirmTestPayment, receiveWebhook } = await import("@/lib/payments/service");
const { paymentSignature, webhookSignature } = await import("@/lib/payments/signature");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Order } = await import("@/lib/models/order");
const { Product } = await import("@/lib/models/product");

const keySecret = process.env.RAZORPAY_KEY_SECRET;
const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
const reference = payable.reference;
const orderId = payable.orderId;
const amount = payable.amount;
const paymentId = `pay_Test${randomBytes(8).toString("hex")}`.slice(0, 18);

await connectToDatabase();
const before = await Order.findOne({ publicReference: reference }).lean();
const stockBefore = (await Product.findOne({ slug: payable.slug }).select("stockQuantity").lean())?.stockQuantity;
record("order_still_unpaid_before_settle", before?.paymentStatus === "pending" && before?.razorpayOrderId === orderId, {
  paymentStatus: before?.paymentStatus,
  razorpayOrderIdPrefix: String(before?.razorpayOrderId || "").slice(0, 12),
  stockBefore,
});

const gateway = {
  async createOrder() {
    throw new Error("not used");
  },
  async fetchPayment(id) {
    if (id !== paymentId) return null;
    return { id: paymentId, orderId, amount, currency: "INR", status: "captured" };
  },
  async listOrderPayments() {
    return [{ id: paymentId, orderId, amount, currency: "INR", status: "captured" }];
  },
  async capturePayment() {
    throw new Error("not used");
  },
};

const bad = await confirmTestPayment(reference, paymentId, "a".repeat(64), gateway);
record("confirm_rejects_bad_signature", bad.ok === false, {});

const sig = paymentSignature(orderId, paymentId, keySecret);
const confirmed = await confirmTestPayment(reference, paymentId, sig, gateway);
const paid = await Order.findOne({ publicReference: reference }).lean();
const stockAfter = (await Product.findOne({ slug: payable.slug }).select("stockQuantity").lean())?.stockQuantity;
record("confirm_marks_paid", Boolean(confirmed.ok && paid?.paymentStatus === "paid"), {
  paymentStatus: paid?.paymentStatus,
  razorpayPaymentIdPrefix: String(paid?.razorpayPaymentId || "").slice(0, 10),
  stockAfter,
  stockUnchanged: stockAfter === stockBefore,
});

const confirmed2 = await confirmTestPayment(reference, paymentId, sig, gateway);
const stockDup = (await Product.findOne({ slug: payable.slug }).select("stockQuantity").lean())?.stockQuantity;
record("duplicate_confirm_idempotent", Boolean(confirmed2.ok && stockDup === stockAfter), {
  stockDup,
});

const eventId = `evt_p2e_${randomBytes(10).toString("hex")}`;
const raw = JSON.stringify({
  event: "payment.captured",
  payload: {
    payment: {
      entity: { id: paymentId, order_id: orderId, status: "captured", amount, currency: "INR" },
    },
  },
});
const whSig = webhookSignature(raw, webhookSecret);
const first = await receiveWebhook({ rawBody: raw, signature: whSig, eventId }, gateway);
const second = await receiveWebhook({ rawBody: raw, signature: whSig, eventId }, gateway);
const stockWh = (await Product.findOne({ slug: payable.slug }).select("stockQuantity").lean())?.stockQuantity;
record("signed_webhook_ok", first.status === 200, { status: first.status, duplicate: first.duplicate });
record("duplicate_webhook_idempotent", second.status === 200 && second.duplicate === true && stockWh === stockAfter, {
  status: second.status,
  duplicate: second.duplicate,
  stockWh,
});

await disconnectDatabase();
const summary = {
  note: "Settlement used a test double gateway returning captured payment for the REAL Razorpay order_id created by prepareTestPayment. Card S2S APIs are not enabled on this Razorpay account; Checkout Test Mode UI was verified at ₹1,999.",
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  reference,
  orderId,
  results,
};
writeFileSync("docs/phase2e-paid-settlement.json", JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, reference }, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
