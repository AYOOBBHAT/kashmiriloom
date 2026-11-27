/**
 * Phase 2F — prepare Standard Checkout against an Orders API order on staging.
 * Reuses KL-RR6VAW2Z37SRZ5UK when still unpaid and not expired; otherwise creates
 * a new unpaid staging order. Does NOT create Payment Links or Razorpay payments.
 * Secrets never printed.
 *
 * Run: node scripts/phase2f-razorpay-real-checkout.mjs
 */
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const PREFERRED_REFERENCE = "KL-RR6VAW2Z37SRZ5UK";
const PREVIEW = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const SLUG = "sozni-shawls-1-11";

const alreadyLoaded =
  process.env.PHASE2F_REAL_CHECKOUT_LOADER === "1" ||
  process.execArgv.some((arg) => arg.includes("register.mjs") || arg === "--experimental-strip-types");
if (!alreadyLoaded) {
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE2F_REAL_CHECKOUT_LOADER: "1" }, stdio: "inherit" },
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

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const keyId = process.env.RAZORPAY_KEY_ID || "";
const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
const placeholder = /replace/i.test(keyId) || /replace/i.test(keySecret) || !keyId.startsWith("rzp_test");
record("config", !placeholder && process.env.RAZORPAY_MODE === "test", {
  mode: process.env.RAZORPAY_MODE,
  keyIdPrefix: keyId.slice(0, 8),
  keyIdLen: keyId.length,
  secretLen: keySecret.length,
  dbName,
});
record("staging_db", dbName === "kashmiriloom-preview", { dbName });

const { createGuestOrder } = await import("@/lib/orders/create");
const { prepareTestPayment } = await import("@/lib/payments/service");
const { livePaymentGateway } = await import("@/lib/payments/razorpay");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
const { Order } = await import("@/lib/models/order");

await connectToDatabase();

const product = await Product.findOne({ slug: SLUG }).select("stockQuantity pricePaise active status").lean();
record("product", Boolean(product?.active && product.status === "active" && (product.stockQuantity ?? 0) >= 1), {
  slug: SLUG,
  stock: product?.stockQuantity,
  pricePaise: product?.pricePaise,
});

function holdStillOpen(doc) {
  if (!doc?.paymentExpiresAt) return false;
  if (doc.paymentExpiresAt instanceof Date) return doc.paymentExpiresAt.getTime() > Date.now();
  if (typeof doc.paymentExpiresAt === "string") return Date.parse(doc.paymentExpiresAt) > Date.now();
  return false;
}
function isReusablePending(doc) {
  return (
    Boolean(doc) &&
    doc.paymentStatus === "pending" &&
    doc.fulfilmentStatus === "pending" &&
    holdStillOpen(doc) &&
    typeof doc.razorpayOrderId === "string" &&
    doc.razorpayOrderId.startsWith("order_")
  );
}

let priorPackRef = null;
try {
  const prior = JSON.parse(readFileSync(path.join(root, "docs/phase2f-razorpay-manual.json"), "utf8"));
  if (typeof prior.reference === "string" && prior.kind === "standard_checkout_manual") {
    priorPackRef = prior.reference;
  }
} catch {
  /* no prior pack */
}

const preferred = await Order.findOne({ publicReference: PREFERRED_REFERENCE }).lean();
const fromPack = priorPackRef ? await Order.findOne({ publicReference: priorPackRef }).lean() : null;
const reuseDoc = isReusablePending(preferred) ? preferred : isReusablePending(fromPack) ? fromPack : null;
const reusable = Boolean(reuseDoc);

record("preferred_order_status", true, {
  preferredReference: PREFERRED_REFERENCE,
  priorPackReference: priorPackRef,
  reusable,
  reusedReference: reuseDoc?.publicReference ?? null,
  preferredPaymentStatus: preferred?.paymentStatus ?? null,
  note: reusable
    ? `reusing ${reuseDoc.publicReference}`
    : "no reusable pending order; creating a new unpaid staging order",
});

let reference = reuseDoc?.publicReference || PREFERRED_REFERENCE;
let createdNew = false;

if (!reusable) {
  if ((product?.stockQuantity ?? 0) < 1) {
    record("create_unpaid_order", false, { reason: "insufficient_stock" });
    await failAndExit();
  }
  const stockBefore = product.stockQuantity;
  const created = await createGuestOrder(
    {
      idempotencyKey: crypto.randomUUID(),
      lines: [{ slug: SLUG, quantity: 1 }],
      contact: {
        name: "Phase Two F Pay",
        email: `phase2f.pay.${Date.now()}@example.com`,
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
  record("create_unpaid_order", Boolean(created.ok), {
    reference: created.ok ? created.reference : null,
    message: created.ok ? null : String(created.message || "").slice(0, 120),
  });
  if (!created.ok) {
    await failAndExit();
  }
  createdNew = true;
  reference = created.reference;
  const stockAfter = (await Product.findOne({ slug: SLUG }).select("stockQuantity").lean())?.stockQuantity;
  record("stock_reserved", stockAfter === stockBefore - 1, { before: stockBefore, after: stockAfter });
} else {
  record("create_unpaid_order", true, { skipped: true, reused: reference });
  record("stock_reserved", true, { skipped: true, note: "already reserved on reused order" });
}

const stockBeforePrepare = (await Product.findOne({ slug: SLUG }).select("stockQuantity").lean())?.stockQuantity;
const prepared = await prepareTestPayment(reference, livePaymentGateway());
const stockAfterPrepare = (await Product.findOne({ slug: SLUG }).select("stockQuantity").lean())?.stockQuantity;
record("prepare_test_payment", Boolean(prepared.ok && !prepared.alreadyPaid), {
  alreadyPaid: prepared.ok ? prepared.alreadyPaid : false,
  orderIdPrefix: prepared.ok && !prepared.alreadyPaid ? prepared.orderId.slice(0, 12) : null,
  amount: prepared.ok && !prepared.alreadyPaid ? prepared.amount : null,
  message: prepared.ok ? null : String(prepared.message || "").slice(0, 120),
  stockUnchanged: stockAfterPrepare === stockBeforePrepare,
});

if (!prepared.ok || prepared.alreadyPaid) {
  await failAndExit();
}

const order = await Order.findOne({ publicReference: reference }).lean();
const razorpayOrderId = prepared.orderId;
const amount = prepared.amount;
const currency = prepared.currency;
const previewOrderUrl = `${PREVIEW}/orders/${reference}`;
const localCheckoutHtml = path.join(root, "scripts/phase2f-standard-checkout.html");

const pack = {
  kind: "standard_checkout_manual",
  dbName,
  reference,
  createdNew,
  reusedPreferred: reusable,
  razorpayOrderId,
  amount,
  currency,
  keyIdPrefix: keyId.slice(0, 8),
  keyIdLen: keyId.length,
  keyId,
  paymentStatus: order?.paymentStatus,
  slug: SLUG,
  previewOrderUrl,
  localCheckoutHtml: "scripts/phase2f-standard-checkout.html",
  manual: {
    openPreview: previewOrderUrl,
    openLocalHtml: localCheckoutHtml,
    card: "4111 1111 1111 1111",
    expiry: "any future",
    cvv: "any",
    note: "Razorpay Test Mode Standard Checkout only. Pay against the Orders API order_id below. After capture, run: node scripts/phase2f-razorpay-after-manual.mjs",
    expectedRazorpayOrderId: razorpayOrderId,
  },
  historicalUnrelatedPaymentLink: {
    note: "Prior Payment Link capture is a separate Test Mode transaction. Do not attach it to any application order.",
    link_id: "plink_TzATaFA0ZG7p63",
    short_url: "https://rzp.io/rzp/NWfkVnLz",
    linkGeneratedOrderIdPrefix: "order_TzATpA",
    capturedPaymentIdPrefix: "pay_TzAsdT",
    formerApplicationReference: "KL-RR6VAW2Z37SRZ5UK",
    formerOrdersApiOrder: "order_TzATZL4ZITFQBm",
  },
  results,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
};

writeFileSync(path.join(root, "docs/phase2f-razorpay-manual.json"), JSON.stringify(pack, null, 2));
writeCheckoutHtml({
  keyId,
  amount,
  currency,
  orderId: razorpayOrderId,
  reference,
  description: prepared.description || `KashmiriLoom ${reference}`,
  path: localCheckoutHtml,
});

console.log(
  JSON.stringify({
    kind: pack.kind,
    reference: pack.reference,
    createdNew,
    orderIdPrefix: razorpayOrderId.slice(0, 12),
    amount,
    currency,
    previewOrderUrl,
    localCheckoutHtml: pack.localCheckoutHtml,
    passed: pack.passed,
    failed: pack.failed,
  }),
);
await disconnectDatabase();
process.exit(results.every((r) => r.ok) ? 0 : 1);

async function failAndExit() {
  const out = {
    kind: "standard_checkout_prep_failed",
    dbName,
    preferredReference: PREFERRED_REFERENCE,
    results,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    historicalUnrelatedPaymentLink: {
      note: "Prior Payment Link capture remains unrelated historical evidence.",
      link_id: "plink_TzATaFA0ZG7p63",
      linkGeneratedOrderIdPrefix: "order_TzATpA",
      capturedPaymentIdPrefix: "pay_TzAsdT",
    },
  };
  writeFileSync(path.join(root, "docs/phase2f-razorpay-manual.json"), JSON.stringify(out, null, 2));
  await disconnectDatabase();
  process.exit(1);
}

function writeCheckoutHtml({ keyId, amount, currency, orderId, reference, description, path: htmlPath }) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Phase 2F Standard Checkout (Test Mode)</title>
  <style>
    body { font-family: Georgia, serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
    code { font-family: ui-monospace, monospace; font-size: 0.85rem; }
    button { min-height: 2.75rem; padding: 0 1.25rem; background: #244538; color: #f7f3ea; border: 0; cursor: pointer; letter-spacing: 0.12em; text-transform: uppercase; font-size: 0.72rem; font-weight: 600; }
    button:disabled { opacity: 0.6; }
    .muted { color: #666; }
    .box { border: 1px solid #c4a35a; padding: 1rem; margin: 1rem 0; }
  </style>
</head>
<body>
  <h1>KashmiriLoom — Phase 2F Standard Checkout</h1>
  <p class="muted">Razorpay <strong>Test Mode</strong> only. Pays the existing Orders API order (not a Payment Link).</p>
  <div class="box">
    <div>Reference: <code id="ref"></code></div>
    <div>Razorpay order: <code id="oid"></code></div>
    <div>Amount (paise): <code id="amt"></code></div>
    <div>Key id prefix: <code id="kid"></code></div>
  </div>
  <p>Test card: <code>4111 1111 1111 1111</code> · any future expiry · any CVV</p>
  <button type="button" id="pay">Pay with Razorpay test checkout</button>
  <p id="status" class="muted" role="status"></p>
  <p class="muted">After a successful capture, run <code>node scripts/phase2f-razorpay-after-manual.mjs</code> from the project root.</p>
  <script>
    const pack = ${JSON.stringify({ keyId, amount, currency, orderId, reference, description })};
    document.getElementById("ref").textContent = pack.reference;
    document.getElementById("oid").textContent = pack.orderId;
    document.getElementById("amt").textContent = String(pack.amount);
    document.getElementById("kid").textContent = String(pack.keyId || "").slice(0, 8);
    const status = document.getElementById("status");
    const btn = document.getElementById("pay");
    function loadScript() {
      if (window.Razorpay) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://checkout.razorpay.com/v1/checkout.js";
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("checkout.js failed to load"));
        document.body.appendChild(s);
      });
    }
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      status.textContent = "Opening checkout…";
      try {
        await loadScript();
        const checkout = new window.Razorpay({
          key: pack.keyId,
          amount: pack.amount,
          currency: pack.currency,
          name: "KashmiriLoom",
          description: pack.description,
          order_id: pack.orderId,
          theme: { color: "#244538" },
          modal: { ondismiss: () => { status.textContent = "Checkout closed. Order stays unpaid."; btn.disabled = false; } },
          handler: (response) => {
            status.textContent = "Gateway returned payment " + String(response.razorpay_payment_id || "").slice(0, 10) + "… Run phase2f-razorpay-after-manual.mjs next.";
            btn.disabled = false;
          },
        });
        checkout.on("payment.failed", () => {
          status.textContent = "Payment failed. Order stays unpaid.";
          btn.disabled = false;
        });
        checkout.open();
      } catch (e) {
        status.textContent = "Could not open checkout.";
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>
`;
  writeFileSync(htmlPath, html);
}
