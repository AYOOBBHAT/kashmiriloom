/**
 * Read-only diagnosis: why listOrderPayments returns 0 for the Phase 2F manual order.
 * Does not create payments, mutate Mongo, trigger webhooks, or print secrets.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const alreadyLoaded =
  process.env.PHASE2F_DIAG_LOADER === "1" ||
  process.execArgv.some((arg) => arg.includes("register.mjs") || arg === "--experimental-strip-types");
if (!alreadyLoaded) {
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE2F_DIAG_LOADER: "1" }, stdio: "inherit" },
  );
  process.exit(result.status === null ? 1 : result.status);
}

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
load(path.join("C:", "Users", "AYOOB", "kashmiriloom-cf-preview", ".dev.vars"));
load(path.join(root, ".dev.vars"));
process.env.RAZORPAY_MODE = "test";

function fingerprint(value) {
  const v = String(value || "");
  return {
    len: v.length,
    prefix: v.slice(0, 8),
    sha256_12: createHash("sha256").update(v).digest("hex").slice(0, 12),
  };
}

const manual = JSON.parse(readFileSync(path.join(root, "docs/phase2f-razorpay-manual.json"), "utf8"));
const orderId = manual.razorpayOrderId;
const linkId = manual.link_id;

const { readTestCheckoutConfig } = await import("@/lib/payments/config");
const cfg = readTestCheckoutConfig();
if (!cfg.ok) {
  console.log(JSON.stringify({ ok: false, config: cfg.code }));
  process.exit(1);
}

const keyIdFp = fingerprint(cfg.config.keyId);
const keySecretFp = fingerprint(cfg.config.keySecret);
const auth = Buffer.from(`${cfg.config.keyId}:${cfg.config.keySecret}`).toString("base64");

async function rzp(pathname) {
  const res = await fetch(`https://api.razorpay.com/v1${pathname}`, {
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { status: res.status, json };
}

const order = await rzp(`/orders/${orderId}`);
const orderPayments = await rzp(`/orders/${orderId}/payments`);
const link = await rzp(`/payment_links/${linkId}`);

// Recent payments (test account) — summarize only, no PII
const recent = await rzp("/payments?count=20");
const recentItems = Array.isArray(recent.json?.items) ? recent.json.items : [];
const recentSummary = recentItems.map((p) => ({
  idPrefix: String(p.id || "").slice(0, 10),
  status: p.status || null,
  amount: p.amount ?? null,
  currency: p.currency || null,
  orderIdPrefix: p.order_id ? String(p.order_id).slice(0, 12) : null,
  orderIdFullMatch: p.order_id === orderId,
  invoiceIdPrefix: p.invoice_id ? String(p.invoice_id).slice(0, 10) : null,
  method: p.method || null,
  captured: Boolean(p.captured),
  notesReceipt: typeof p.notes?.receipt === "string" ? p.notes.receipt.slice(0, 24) : null,
  description: typeof p.description === "string" ? p.description.slice(0, 80) : null,
}));

const capturedOnExpectedOrder = recentSummary.filter((p) => p.orderIdFullMatch && (p.status === "captured" || p.captured));
const capturedOther = recentSummary.filter((p) => !p.orderIdFullMatch && (p.status === "captured" || p.captured));

// SDK path used by the verification script
const Razorpay = (await import("razorpay")).default;
const client = new Razorpay({ key_id: cfg.config.keyId, key_secret: cfg.config.keySecret });
let sdkPage = null;
let sdkError = null;
try {
  sdkPage = await client.orders.fetchPayments(orderId);
} catch (e) {
  sdkError = e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160);
}
const sdkItems = Array.isArray(sdkPage?.items) ? sdkPage.items : [];
const sdkMapped = sdkItems.map((item) => ({
  idPrefix: String(item.id || "").slice(0, 10),
  hasOrderId: Boolean(item.order_id),
  orderIdPrefix: item.order_id ? String(item.order_id).slice(0, 12) : null,
  status: item.status || null,
  amount: item.amount ?? null,
  currency: item.currency || null,
  // mirrors toRemote null conditions
  wouldMap: Boolean(item.id && item.order_id && item.currency && item.status && Number.isSafeInteger(Number(item.amount))),
}));

const linkEntity = link.json || {};
const linkPayments = Array.isArray(linkEntity.payments) ? linkEntity.payments : null;
const linkOrderId = linkEntity.order_id || linkEntity.order_id || null;

const out = {
  ok: true,
  credentials: {
    mode: process.env.RAZORPAY_MODE || null,
    keyId: keyIdFp,
    keySecret: { len: keySecretFp.len, sha256_12: keySecretFp.sha256_12 },
    keyIdLooksTest: String(cfg.config.keyId).startsWith("rzp_test_"),
  },
  expected: {
    reference: manual.reference,
    razorpayOrderId: orderId,
    linkId,
    shortUrlHost: manual.short_url ? new URL(manual.short_url).host : null,
    amount: manual.amount,
  },
  orderFetch: {
    httpStatus: order.status,
    id: order.json?.id || null,
    amount: order.json?.amount ?? null,
    currency: order.json?.currency || null,
    status: order.json?.status || null,
    receipt: typeof order.json?.receipt === "string" ? order.json.receipt.slice(0, 24) : null,
    attempts: order.json?.attempts ?? null,
  },
  orderPaymentsApi: {
    httpStatus: orderPayments.status,
    count: orderPayments.json?.count ?? null,
    itemCount: Array.isArray(orderPayments.json?.items) ? orderPayments.json.items.length : null,
    items: Array.isArray(orderPayments.json?.items)
      ? orderPayments.json.items.map((p) => ({
          idPrefix: String(p.id || "").slice(0, 10),
          status: p.status || null,
          orderIdPrefix: p.order_id ? String(p.order_id).slice(0, 12) : null,
          amount: p.amount ?? null,
        }))
      : [],
    error: orderPayments.json?.error
      ? {
          code: orderPayments.json.error.code || null,
          description: String(orderPayments.json.error.description || "").slice(0, 160),
        }
      : null,
  },
  sdkFetchPayments: {
    error: sdkError,
    rawItemCount: sdkItems.length,
    mappedWouldCount: sdkMapped.filter((i) => i.wouldMap).length,
    items: sdkMapped,
  },
  paymentLink: {
    httpStatus: link.status,
    id: linkEntity.id || null,
    status: linkEntity.status || null,
    amount: linkEntity.amount ?? null,
    currency: linkEntity.currency || null,
    orderIdOnLink: linkOrderId ? String(linkOrderId).slice(0, 16) : null,
    orderIdMatchesExpected: linkOrderId ? linkOrderId === orderId : null,
    // Payment links often expose payment ids differently
    paymentsFieldType: linkPayments === null ? typeof linkEntity.payments : "array",
    paymentsCount: Array.isArray(linkEntity.payments) ? linkEntity.payments.length : null,
    paymentIdPrefixes: Array.isArray(linkEntity.payments)
      ? linkEntity.payments.map((p) => String(typeof p === "string" ? p : p?.id || "").slice(0, 10))
      : Array.isArray(linkEntity.payments)
        ? []
        : linkEntity.payment_id
          ? [String(linkEntity.payment_id).slice(0, 10)]
          : [],
    notesReceipt: typeof linkEntity.notes?.receipt === "string" ? linkEntity.notes.receipt.slice(0, 24) : null,
    referenceId: typeof linkEntity.reference_id === "string" ? linkEntity.reference_id.slice(0, 24) : null,
    error: link.json?.error
      ? { code: link.json.error.code || null, description: String(link.json.error.description || "").slice(0, 160) }
      : null,
  },
  recentPayments: {
    httpStatus: recent.status,
    count: recentItems.length,
    capturedOnExpectedOrder,
    capturedOtherOrderOrNoOrder: capturedOther,
  },
};

writeFileSync(path.join(root, "docs/phase2f-razorpay-diagnose.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
