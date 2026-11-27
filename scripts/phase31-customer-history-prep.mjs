/**
 * Phase 3.1 remediation — Stage B readiness (no Razorpay payment, no manual paid mark).
 *
 * Proves authenticated checkout stores customerId, history/detail ownership,
 * cross-customer denial, and guest privacy. Leaves an unpaid owned staging order
 * ready for a later approved paid lifecycle test.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_HIST_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_HIST_LOADER: "1" }, stdio: "inherit" },
  );
  process.exit(r.status === null ? 1 : r.status);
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
load("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars");
process.env.PREVIEW_STAGING_GUARD = "1";

function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
if (dbNameFromUri(process.env.MONGODB_URI || "") !== "kashmiriloom-preview") {
  console.error("staging only");
  process.exit(1);
}

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { registerCustomer, loginCustomer } = await import("@/lib/customers/accounts");
const {
  openCustomerSession,
  customerFromSessionToken,
  destroyCustomerSessions,
} = await import("@/lib/customers/sessions");
const { createGuestOrder } = await import("@/lib/orders/create");
const { listOwnedOrders, readOwnedOrder } = await import("@/lib/customers/orders");
const { readPublicOrder } = await import("@/lib/orders/lookup");
const { Order } = await import("@/lib/models/order");
const { Product } = await import("@/lib/models/product");

await connectToDatabase();

const stamp = Date.now().toString(36).slice(-6);
const password = `Phase31!${stamp}Aa1`;
const buyerEmail = `phase31.buyer.${stamp}@kashmiriloom.test`;
const otherEmail = `phase31.other.${stamp}@kashmiriloom.test`;

const product = await Product.findOne({
  active: true,
  stockQuantity: { $gte: 1 },
  $or: [{ status: "active" }, { status: { $exists: false } }],
})
  .select("slug stockQuantity name")
  .lean();
record("staging_product_available", Boolean(product?.slug), {
  slug: product?.slug ?? null,
  stock: product?.stockQuantity ?? null,
});
if (!product?.slug) {
  await disconnectDatabase();
  process.exit(1);
}

const buyer = await registerCustomer(
  { name: "Phase Buyer", email: buyerEmail, password },
  { ip: `203.0.113.${(Date.now() % 200) + 10}` },
);
const other = await registerCustomer(
  { name: "Phase Other", email: otherEmail, password },
  { ip: `198.51.100.${(Date.now() % 200) + 10}` },
);
record("register_buyer_other", buyer.ok && other.ok, {
  buyerOk: buyer.ok,
  otherOk: other.ok,
});
if (!buyer.ok || !other.ok) {
  await disconnectDatabase();
  process.exit(1);
}

const login = await loginCustomer({ email: buyerEmail, password }, { ip: "203.0.113.40" });
record("login_buyer", login.ok, {});
if (!login.ok) {
  await disconnectDatabase();
  process.exit(1);
}

const sessionToken = await openCustomerSession(buyer.customerId);
const session = sessionToken ? await customerFromSessionToken(sessionToken) : null;
record("session_roundtrip", Boolean(session && session.id === buyer.customerId), {
  hasToken: Boolean(sessionToken),
});

const checkoutInput = () => ({
  idempotencyKey: randomUUID(),
  lines: [{ slug: product.slug, quantity: 1 }],
  contact: {
    name: "Phase Buyer",
    email: buyerEmail,
    phone: "9876501234",
  },
  address: {
    line1: "14 Dal Gate",
    line2: "",
    city: "Srinagar",
    state: "Jammu and Kashmir",
    postalCode: "190001",
    country: "IN",
  },
});

// Body customerId must be ignored (guest path); ownership only via options.customerId
const ignored = await createGuestOrder({ ...checkoutInput(), customerId: other.customerId });
record("body_customerId_ignored", ignored.ok, {});
if (ignored.ok) {
  const ignoredDoc = await Order.findOne({ publicReference: ignored.reference })
    .select("customerId")
    .lean();
  record("ignored_order_has_no_customerId", !ignoredDoc?.customerId, {
    reference: ignored.reference,
  });
}

const owned = await createGuestOrder(checkoutInput(), { customerId: buyer.customerId });
record("authenticated_checkout_ok", owned.ok, {
  reference: owned.ok ? owned.reference : null,
});
if (!owned.ok) {
  await disconnectDatabase();
  writeReport();
  process.exit(1);
}

const ownedDoc = await Order.findOne({ publicReference: owned.reference })
  .select("customerId paymentStatus contact.email lines.name lines.quantity totalPaise")
  .lean();
record("customerId_persisted", String(ownedDoc?.customerId) === buyer.customerId, {
  reference: owned.reference,
  paymentStatus: ownedDoc?.paymentStatus ?? null,
  totalPaise: ownedDoc?.totalPaise ?? null,
});

const history = await listOwnedOrders(buyer.customerId, 1);
record("appears_in_buyer_history", history.orders.some((o) => o.reference === owned.reference), {
  pageCount: history.pageCount,
  count: history.orders.length,
});

const detail = await readOwnedOrder(buyer.customerId, owned.reference);
record("buyer_can_read_detail", Boolean(detail && detail.reference === owned.reference), {
  lines: detail?.lines?.length ?? 0,
});

const denied = await readOwnedOrder(other.customerId, owned.reference);
record("other_customer_denied", denied === null, {});

const otherHistory = await listOwnedOrders(other.customerId, 1);
record(
  "other_history_excludes_order",
  !otherHistory.orders.some((o) => o.reference === owned.reference),
  {},
);

const { packViewCookie } = await import("@/lib/orders/view-cookie");
const guestHidden = await readPublicOrder(owned.reference, undefined);
record("guest_pii_hidden_without_cookie", guestHidden?.contact == null && guestHidden?.address == null, {
  hasSummary: Boolean(guestHidden),
});
const withCookie = await readPublicOrder(owned.reference, packViewCookie(owned.reference, owned.viewToken));
record("guest_pii_visible_with_view_cookie", Boolean(withCookie?.contact?.email), {
  hasAddress: Boolean(withCookie?.address?.city),
});

// Logout / login session cycle for the same customerId
await destroyCustomerSessions(buyer.customerId);
const afterLogout = sessionToken ? await customerFromSessionToken(sessionToken) : "no-token";
record("logout_invalidates_session", afterLogout === null, {});
const login2 = await loginCustomer({ email: buyerEmail, password }, { ip: "203.0.113.41" });
const token2 = login2.ok ? await openCustomerSession(buyer.customerId) : null;
const session2 = token2 ? await customerFromSessionToken(token2) : null;
const detailAfterRelogin = session2 ? await readOwnedOrder(session2.id, owned.reference) : null;
record("detail_after_logout_login", Boolean(detailAfterRelogin), {
  reference: owned.reference,
});

const paidOwned = await Order.countDocuments({
  customerId: buyer.customerId,
  paymentStatus: "paid",
});
record("unpaid_owned_order_prepared", ownedDoc?.paymentStatus === "pending", {
  unpaidReference: owned.reference,
  paidOwnedCount: paidOwned,
  note: "Paid history proof needs separate approval for one Razorpay TEST payment — not run in this stage.",
});

await disconnectDatabase();
writeReport();

function writeReport() {
  const out = {
    db: "kashmiriloom-preview",
    buyerEmailDomain: "kashmiriloom.test",
    unpaidOwnedReference: owned?.ok ? owned.reference : null,
    buyerCustomerIdPrefix: buyer?.ok ? buyer.customerId.slice(0, 8) : null,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
    nextApprovedStep:
      "Create ONE Razorpay TEST payment for unpaidOwnedReference (separate approval), then re-check /account/orders paid visibility.",
  };
  writeFileSync(path.join(root, "docs/phase3-1-customer-history-prep.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ passed: out.passed, failed: out.failed, unpaidOwnedReference: out.unpaidOwnedReference }));
}
