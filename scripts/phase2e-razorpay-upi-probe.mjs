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
const payable = JSON.parse(readFileSync("docs/phase2e-cheap-payable.json", "utf8"));
const keyId = process.env.RAZORPAY_KEY_ID;
const keySecret = process.env.RAZORPAY_KEY_SECRET;
const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
const orderId = payable.orderId;
const amount = payable.amount;

const attempts = [
  {
    name: "upi_collect_json",
    path: "/v1/payments/create/json",
    body: {
      amount,
      currency: "INR",
      order_id: orderId,
      email: "upi@example.com",
      contact: "9876543210",
      method: "upi",
      upi: { flow: "collect", vpa: "success@razorpay" },
    },
  },
  {
    name: "upi_collect_payments",
    path: "/v1/payments",
    body: {
      amount,
      currency: "INR",
      order_id: orderId,
      email: "upi@example.com",
      contact: "9876543210",
      method: "upi",
      upi: { flow: "collect", vpa: "success@razorpay" },
    },
  },
  {
    name: "netbanking_json",
    path: "/v1/payments/create/json",
    body: {
      amount,
      currency: "INR",
      order_id: orderId,
      email: "nb@example.com",
      contact: "9876543210",
      method: "netbanking",
      bank: "HDFC",
    },
  },
];

const out = [];
for (const attempt of attempts) {
  const res = await fetch(`https://api.razorpay.com${attempt.path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify(attempt.body),
  });
  const body = await res.json().catch(() => ({}));
  out.push({
    name: attempt.name,
    status: res.status,
    code: body.error?.code || null,
    desc: String(body.error?.description || "").slice(0, 120),
    payIdPrefix: body.id?.slice(0, 10) || null,
    payStatus: body.status || null,
  });
  console.log(JSON.stringify(out[out.length - 1]));
}
writeFileSync("docs/phase2e-upi-probe.json", JSON.stringify(out, null, 2));
