/**
 * After a real Razorpay Test Mode Standard Checkout payment against our Orders API order,
 * verify paid transition, webhook idempotency, and stock.
 * Distinguishes real pay_* ids from pay_Test* doubles and Payment Link order mismatches.
 *
 * Runnable as: node scripts/phase2f-razorpay-after-manual.mjs
 * Or: npm run phase2f:razorpay-after-manual
 */
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);

const alreadyLoaded =
  process.env.PHASE2F_AFTER_MANUAL_LOADER === "1" ||
  process.execArgv.some((arg) => arg.includes("register.mjs") || arg === "--experimental-strip-types");
if (!alreadyLoaded) {
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE2F_AFTER_MANUAL_LOADER: "1" }, stdio: "inherit" },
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
process.env.PREVIEW_STAGING_GUARD = "1";
process.env.RAZORPAY_MODE = "test";

function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
const dbName = dbNameFromUri(process.env.MONGODB_URI || "");
if (dbName !== "kashmiriloom-preview") {
  console.error(JSON.stringify({ ok: false, error: "staging_db_required", dbName: dbName || null }));
  process.exit(1);
}

const manual = JSON.parse(readFileSync(path.join(root, "docs/phase2f-razorpay-manual.json"), "utf8"));
const reference = manual.reference;
const expectedOrderId = manual.razorpayOrderId;
const keyId = process.env.RAZORPAY_KEY_ID || "";
const keySecret = process.env.RAZORPAY_KEY_SECRET;
const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

record("staging_db", dbName === "kashmiriloom-preview", { dbName });
record("test_mode_credentials", keyId.startsWith("rzp_test_") && process.env.RAZORPAY_MODE === "test", {
  mode: process.env.RAZORPAY_MODE,
  keyIdPrefix: keyId.slice(0, 8),
  keyIdLen: keyId.length,
  secretLen: String(keySecret || "").length,
});

if (!expectedOrderId || !String(expectedOrderId).startsWith("order_")) {
  record("manual_pack_order_id", false, { reason: "missing_or_invalid_razorpayOrderId" });
  writeOut("invalid_manual_pack");
  process.exit(1);
}

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { confirmTestPayment, receiveWebhook } = await import("@/lib/payments/service");
const { livePaymentGateway } = await import("@/lib/payments/razorpay");
const { paymentSignature, webhookSignature } = await import("@/lib/payments/signature");
const { Order } = await import("@/lib/models/order");
const { Product } = await import("@/lib/models/product");

await connectToDatabase();
const before = await Order.findOne({ publicReference: reference }).lean();
const stockBefore = (await Product.findOne({ slug: "sozni-shawls-1-11" }).select("stockQuantity").lean())?.stockQuantity;

const appOrderMatches = Boolean(before?.razorpayOrderId && before.razorpayOrderId === expectedOrderId);
record("app_order_matches_expected_rzp_order", appOrderMatches, {
  paymentStatus: before?.paymentStatus ?? null,
  appOrderIdPrefix: before?.razorpayOrderId ? String(before.razorpayOrderId).slice(0, 12) : null,
  expectedOrderIdPrefix: String(expectedOrderId).slice(0, 12),
  stockBefore,
});

const gateway = livePaymentGateway();
if (!gateway) {
  record("gateway_configured", false);
  writeOut("gateway_unconfigured");
  await disconnectDatabase();
  process.exit(1);
}
record("gateway_configured", true);

const listed = await gateway.listOrderPayments(expectedOrderId).catch((e) => ({
  error: e instanceof Error ? e.message : String(e),
}));
const payments = Array.isArray(listed) ? listed : [];
const onExpected = payments.filter((p) => p.orderId === expectedOrderId);
const capturedOrAuth = onExpected.find((p) => p.status === "captured" || p.status === "authorized");
const isRealGateway = Boolean(
  capturedOrAuth?.id &&
    /^pay_[A-Za-z0-9]+$/.test(capturedOrAuth.id) &&
    !String(capturedOrAuth.id).startsWith("pay_Test"),
);

record("gateway_payment_on_expected_order", Boolean(capturedOrAuth) && isRealGateway, {
  paymentIdPrefix: capturedOrAuth ? String(capturedOrAuth.id).slice(0, 10) : null,
  status: capturedOrAuth?.status || null,
  orderIdPrefix: capturedOrAuth ? String(capturedOrAuth.orderId).slice(0, 12) : null,
  isRealGateway,
  paymentCountOnExpectedOrder: onExpected.length,
  listError: listed?.error || null,
});

if (!capturedOrAuth || !isRealGateway) {
  const hist = manual.historicalUnrelatedPaymentLink || {};
  record("order_id_mismatch_or_no_capture", false, {
    expectedOrderIdPrefix: String(expectedOrderId).slice(0, 12),
    paymentsOnExpectedOrder: onExpected.length,
    historicalLinkOrderPrefix: hist.linkGeneratedOrderIdPrefix || null,
    historicalPaymentPrefix: hist.capturedPaymentIdPrefix || null,
    hint: "If Dashboard shows a capture on a Payment Link order (e.g. order_TzATpA…), that is not this Standard Checkout order. Pay via scripts/phase2f-standard-checkout.html or the preview order page.",
  });
  writeOut("no_real_capture_on_expected_order");
  await disconnectDatabase();
  process.exit(1);
}

record("payment_belongs_to_exact_order", capturedOrAuth.orderId === expectedOrderId, {
  paymentOrderIdPrefix: String(capturedOrAuth.orderId).slice(0, 12),
  expectedOrderIdPrefix: String(expectedOrderId).slice(0, 12),
});

if (before?.paymentStatus !== "paid") {
  const sig = paymentSignature(expectedOrderId, capturedOrAuth.id, keySecret);
  const confirmed = await confirmTestPayment(reference, capturedOrAuth.id, sig, gateway);
  record("confirm_signature_and_settle", Boolean(confirmed.ok), {
    message: confirmed.ok ? null : String(confirmed.message || "").slice(0, 120),
    startedAs: capturedOrAuth.status,
  });
} else {
  record("confirm_signature_and_settle", true, { alreadyPaid: true });
}

const paid = await Order.findOne({ publicReference: reference }).lean();
const stockAfter = (await Product.findOne({ slug: "sozni-shawls-1-11" }).select("stockQuantity").lean())?.stockQuantity;
record("paid_state", paid?.paymentStatus === "paid", {
  paymentStatus: paid?.paymentStatus,
  paymentIdPrefix: String(paid?.razorpayPaymentId || "").slice(0, 10),
  stockAfter,
  stockUnchangedAfterConfirm: stockAfter === stockBefore,
});

let finalGatewayStatus = null;
if (paid?.razorpayPaymentId) {
  const fetched = await gateway.fetchPayment(paid.razorpayPaymentId).catch(() => null);
  finalGatewayStatus = fetched?.status || null;
  record("gateway_payment_captured", fetched?.status === "captured", {
    status: finalGatewayStatus,
    orderIdMatch: fetched?.orderId === expectedOrderId,
    // authorized remains supported by settlePayment; final success requires captured
  });
} else {
  record("gateway_payment_captured", false, { reason: "no_payment_id_on_app_order" });
}

if (paid?.paymentStatus === "paid" && paid.razorpayPaymentId) {
  const eventId = `evt_p2f_${randomBytes(10).toString("hex")}`;
  const rawBody = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: paid.razorpayPaymentId,
          order_id: expectedOrderId,
          amount: manual.amount ?? paid.totalPaise,
          currency: "INR",
          status: "captured",
        },
      },
    },
  });
  const sig = webhookSignature(rawBody, webhookSecret);
  const wh1 = await receiveWebhook({ rawBody, signature: sig, eventId }, gateway);
  const wh2 = await receiveWebhook({ rawBody, signature: sig, eventId }, gateway);
  const stockWh = (await Product.findOne({ slug: "sozni-shawls-1-11" }).select("stockQuantity").lean())?.stockQuantity;
  record("signed_webhook", wh1.status === 200, { status: wh1.status, duplicate: wh1.duplicate });
  record("duplicate_webhook_idempotent", wh2.status === 200 && Boolean(wh2.duplicate), {
    status: wh2.status,
    duplicate: wh2.duplicate,
    stockWh,
    stockStable: stockWh === stockAfter,
  });
}

function writeOut(kind) {
  const out = {
    kind,
    reference,
    expectedOrderIdPrefix: String(expectedOrderId || "").slice(0, 12),
    dbName,
    results,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
  writeFileSync(path.join(root, "docs/phase2f-razorpay-after-manual.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ kind: out.kind, passed: out.passed, failed: out.failed, reference, dbName }));
}

const allCritical =
  results.find((r) => r.name === "paid_state")?.ok &&
  results.find((r) => r.name === "gateway_payment_captured")?.ok &&
  results.find((r) => r.name === "gateway_payment_on_expected_order")?.ok;

writeOut(allCritical ? "real_gateway_standard_checkout" : "verification_incomplete");
await disconnectDatabase();
process.exit(allCritical && results.every((r) => r.ok) ? 0 : 1);
