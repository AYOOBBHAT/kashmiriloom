import crypto from "node:crypto";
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

const { createGuestOrder } = await import("@/lib/orders/create");
const { prepareTestPayment } = await import("@/lib/payments/service");
const { livePaymentGateway } = await import("@/lib/payments/razorpay");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
const { Order } = await import("@/lib/models/order");

await connectToDatabase();
await Product.updateOne({ slug: "nishat" }, { $set: { stockQuantity: 10, active: true, status: "active" } });
const created = await createGuestOrder(
  {
    idempotencyKey: crypto.randomUUID(),
    lines: [{ slug: "nishat", quantity: 1 }],
    contact: {
      name: "Phase Two E Pay",
      email: `phase2e.browser.${Date.now()}@example.com`,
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
if (!created.ok) {
  console.log(JSON.stringify({ ok: false, message: created.message }));
  process.exit(1);
}
const prepared = await prepareTestPayment(created.reference, livePaymentGateway());
const order = await Order.findOne({ publicReference: created.reference }).lean();
const out = {
  ok: Boolean(prepared.ok && !prepared.alreadyPaid),
  reference: created.reference,
  orderId: prepared.ok && !prepared.alreadyPaid ? prepared.orderId : null,
  amount: prepared.ok && !prepared.alreadyPaid ? prepared.amount : null,
  keyIdPrefix: prepared.ok && !prepared.alreadyPaid ? prepared.keyId.slice(0, 8) : null,
  paymentStatus: order?.paymentStatus,
  stock: (await Product.findOne({ slug: "nishat" }).select("stockQuantity").lean())?.stockQuantity,
};
writeFileSync(path.join(root, "docs", "phase2e-payable-order.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
await disconnectDatabase();
process.exit(out.ok ? 0 : 1);
