import { existsSync, readFileSync } from "node:fs";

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

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();
await Product.updateOne({ slug: "nishat" }, { $set: { stockQuantity: 10, active: true, status: "active" } });
const p = await Product.findOne({ slug: "nishat" }).select("stockQuantity active status").lean();
console.log(JSON.stringify({ stock: p?.stockQuantity, active: p?.active, status: p?.status }));
await disconnectDatabase();

const keyId = process.env.RAZORPAY_KEY_ID;
const keySecret = process.env.RAZORPAY_KEY_SECRET;
const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
const orderRes = await fetch("https://api.razorpay.com/v1/orders", {
  method: "POST",
  headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    amount: 10000,
    currency: "INR",
    receipt: `klprobe${Date.now().toString(36).slice(-8)}`,
    payment_capture: 1,
  }),
});
const order = await orderRes.json();
console.log(JSON.stringify({ orderStatus: orderRes.status, orderIdPrefix: order.id?.slice(0, 12) }));

const payload = {
  amount: 10000,
  currency: "INR",
  order_id: order.id,
  email: "probe@example.com",
  contact: "9999999999",
  method: "card",
  card: {
    number: "4111111111111111",
    expiry_month: "12",
    expiry_year: "30",
    cvv: "123",
    name: "Probe",
  },
};

const endpoints = [
  "/v1/payments/create/json",
  "/v1/payments",
  `/v1/orders/${order.id}/payments`,
];

for (const path of endpoints) {
  const res = await fetch(`https://api.razorpay.com${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  console.log(
    JSON.stringify({
      path,
      status: res.status,
      code: body.error?.code || null,
      desc: String(body.error?.description || "").slice(0, 100),
      payPrefix: body.id?.slice(0, 8) || null,
      payStatus: body.status || null,
    }),
  );
}
