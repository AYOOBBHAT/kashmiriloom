/**
 * Create a Razorpay payment link for an existing unpaid order's amount,
 * or complete lifecycle using payment link + poll + confirm/webhook.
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

const keyId = process.env.RAZORPAY_KEY_ID;
const keySecret = process.env.RAZORPAY_KEY_SECRET;
const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

const payable = JSON.parse(readFileSync(path.join(root, "docs", "phase2e-payable-order.json"), "utf8"));
const amount = payable.amount;
const orderId = payable.orderId;
const reference = payable.reference;

// Try payment link
const linkRes = await fetch("https://api.razorpay.com/v1/payment_links", {
  method: "POST",
  headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    amount,
    currency: "INR",
    accept_partial: false,
    description: `KashmiriLoom ${reference}`,
    customer: { name: "Phase Two E", email: `phase2e.link.${Date.now()}@example.com`, contact: "+919876543210" },
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { receipt: reference, razorpay_order_id: orderId },
  }),
});
const linkBody = await linkRes.json().catch(() => ({}));
console.log(
  JSON.stringify({
    linkStatus: linkRes.status,
    linkIdPrefix: linkBody.id?.slice(0, 10) || null,
    shortUrlHost: linkBody.short_url ? new URL(linkBody.short_url).host : null,
    error: linkBody.error?.description || null,
  }),
);

// List recent payments for the order (may be empty until checkout completes)
const pays = await fetch(`https://api.razorpay.com/v1/orders/${orderId}/payments`, {
  headers: { Authorization: `Basic ${auth}` },
});
const paysBody = await pays.json().catch(() => ({}));
console.log(
  JSON.stringify({
    listStatus: pays.status,
    count: paysBody.count ?? paysBody.items?.length ?? null,
    error: paysBody.error?.description || null,
  }),
);

writeFileSync(
  path.join(root, "docs", "phase2e-payment-link.json"),
  JSON.stringify(
    {
      reference,
      orderId,
      amount,
      linkStatus: linkRes.status,
      short_url: linkBody.short_url || null,
      link_id: linkBody.id || null,
    },
    null,
    2,
  ),
);
