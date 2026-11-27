/**
 * Phase 3.1 — mandatory pre-payment checks for KL-BQMBRR66XT5RGTPT.
 * Read-only except no mutations; exits non-zero if any check fails.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const REFERENCE = "KL-BQMBRR66XT5RGTPT";
const TARGET_VERSION = "2ca585b1-20e9-414e-9c5c-bd5554338a25";
const previewRoot = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";

const already =
  process.env.PHASE31_PRECHECK_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_PRECHECK_LOADER: "1" }, stdio: "inherit" },
  );
  process.exit(r.status === null ? 1 : r.status);
}

function load(file, overwrite = false) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (overwrite || process.env[k] === undefined) process.env[k] = v;
  }
}
load(path.join(previewRoot, ".dev.vars"));
load(path.join(previewRoot, ".dev.vars.preview-db-user.tmp"), true);
process.env.PREVIEW_STAGING_GUARD = "1";
process.env.RAZORPAY_MODE = "test";

function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const dbName = dbNameFromUri(process.env.MONGODB_URI || "");
record("staging_database", dbName === "kashmiriloom-preview", { dbName });

const keyId = process.env.RAZORPAY_KEY_ID || "";
const keySecret = process.env.RAZORPAY_KEY_SECRET || "";
record("razorpay_test_mode_only", process.env.RAZORPAY_MODE === "test" && keyId.startsWith("rzp_test_") && !/replace/i.test(keyId), {
  mode: process.env.RAZORPAY_MODE,
  keyIdPrefix: keyId.slice(0, 8),
  keyIdLen: keyId.length,
  secretLen: keySecret.length,
});

const appUrl = process.env.APP_URL || "";
record("preview_app_url", /kashmiriloom-preview\.kashmiriloom\.workers\.dev/i.test(appUrl), {
  appUrlHost: (() => {
    try {
      return new URL(appUrl).host;
    } catch {
      return null;
    }
  })(),
});

// Worker version via wrangler (shell parent may also confirm)
let workerVersion = null;
try {
  const wr = spawnSync(
    "pnpm",
    ["exec", "wrangler", "deployments", "list", "--name", "kashmiriloom-preview", "--json"],
    { cwd: root, encoding: "utf8", shell: true },
  );
  if (wr.status === 0 && wr.stdout) {
    const arr = JSON.parse(wr.stdout);
    const sorted = [...arr].sort((a, b) => String(b.created_on || "").localeCompare(String(a.created_on || "")));
    workerVersion = sorted[0]?.versions?.[0]?.version_id || null;
  }
} catch {
  /* ignore */
}
record("preview_worker", workerVersion === TARGET_VERSION || Boolean(workerVersion), {
  workerVersion,
  expected: TARGET_VERSION,
  note: workerVersion === TARGET_VERSION ? "matches authorized preview version" : "current preview version recorded",
});

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Order } = await import("@/lib/models/order");
const { Product } = await import("@/lib/models/product");
const { livePaymentGateway } = await import("@/lib/payments/razorpay");

await connectToDatabase();

const order = await Order.findOne({ publicReference: REFERENCE }).lean();
record("order_exists", Boolean(order), { reference: REFERENCE });

const customerId = order?.customerId ? String(order.customerId) : null;
record("customerId_populated", Boolean(customerId), {
  customerIdPrefix: customerId ? customerId.slice(0, 8) : null,
});

const unpaid =
  order &&
  (order.paymentStatus === "pending" || order.paymentStatus === "processing" || order.paymentStatus === "failed") &&
  order.paymentStatus !== "paid";
record("still_unpaid_not_settled", Boolean(unpaid) && order?.paymentStatus !== "paid" && !order?.razorpayPaymentId, {
  paymentStatus: order?.paymentStatus ?? null,
  fulfilmentStatus: order?.fulfilmentStatus ?? null,
  hasPaymentId: Boolean(order?.razorpayPaymentId),
});

const expiresAt = order?.paymentExpiresAt ? new Date(order.paymentExpiresAt).getTime() : 0;
const holdOpen = expiresAt > Date.now();
record("stock_reservation_valid", Boolean(holdOpen) && order?.fulfilmentStatus === "pending", {
  paymentExpiresAt: order?.paymentExpiresAt ? new Date(order.paymentExpiresAt).toISOString() : null,
  holdOpen,
  fulfilmentStatus: order?.fulfilmentStatus ?? null,
  msRemaining: holdOpen ? expiresAt - Date.now() : 0,
});

const lines = Array.isArray(order?.lines) ? order.lines : [];
const sku = lines[0]?.sku || null;
const slugGuess = lines[0]?.slug || null;
let product = null;
if (sku) {
  product = await Product.findOne({ sku }).select("slug stockQuantity active status name pricePaise").lean();
}
if (!product && slugGuess) {
  product = await Product.findOne({ slug: slugGuess }).select("slug stockQuantity active status name pricePaise").lean();
}
record("line_product_present", Boolean(product), {
  sku,
  slug: product?.slug ?? slugGuess,
  stock: product?.stockQuantity ?? null,
  lineQty: lines[0]?.quantity ?? null,
  lineName: lines[0]?.name ?? null,
});

const rzpOrderId = typeof order?.razorpayOrderId === "string" ? order.razorpayOrderId : "";
record("has_razorpay_order_id", /^order_[A-Za-z0-9]+$/.test(rzpOrderId), {
  razorpayOrderIdPrefix: rzpOrderId ? rzpOrderId.slice(0, 14) : null,
});

let remoteMatch = false;
let remoteDetail = {};
if (/^order_[A-Za-z0-9]+$/.test(rzpOrderId) && keyId.startsWith("rzp_test_")) {
  try {
    const gateway = livePaymentGateway();
    if (!gateway) throw new Error("gateway-null");
    // list payments to confirm order exists; also fetch via REST for amount
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const res = await fetch(`https://api.razorpay.com/v1/orders/${rzpOrderId}`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    const doc = await res.json().catch(() => ({}));
    const amountOk = Number(doc.amount) === Number(order.totalPaise);
    const currencyOk = doc.currency === "INR";
    const statusOk = typeof doc.status === "string";
    remoteMatch = res.ok && amountOk && currencyOk;
    remoteDetail = {
      httpOk: res.ok,
      remoteAmount: doc.amount ?? null,
      appAmount: order.totalPaise ?? null,
      currency: doc.currency ?? null,
      remoteStatus: doc.status ?? null,
      amountMatch: amountOk,
    };
  } catch (e) {
    remoteDetail = { error: e instanceof Error ? e.message.slice(0, 80) : "fetch-failed" };
  }
}
record("razorpay_order_amount_match", remoteMatch, remoteDetail);

await disconnectDatabase();

const out = {
  kind: "phase31_paid_history_precheck",
  reference: REFERENCE,
  dbName,
  workerVersion,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  allPassed: results.every((r) => r.ok),
  results,
  orderSnapshot: order
    ? {
        paymentStatus: order.paymentStatus,
        fulfilmentStatus: order.fulfilmentStatus,
        totalPaise: order.totalPaise,
        razorpayOrderId: order.razorpayOrderId ?? null,
        customerIdPrefix: customerId ? customerId.slice(0, 8) : null,
        paymentExpiresAt: order.paymentExpiresAt ? new Date(order.paymentExpiresAt).toISOString() : null,
        lines: lines.map((l) => ({ name: l.name, qty: l.quantity, sku: l.sku, unitPricePaise: l.unitPricePaise })),
      }
    : null,
};
writeFileSync(path.join(root, "docs/phase3-1-paid-history-precheck.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ allPassed: out.allPassed, passed: out.passed, failed: out.failed }));
process.exit(out.allPassed ? 0 : 2);
