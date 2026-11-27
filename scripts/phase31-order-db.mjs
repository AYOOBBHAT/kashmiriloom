import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_DB_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_DB_LOADER: "1" }, stdio: "inherit" },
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

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Order } = await import("@/lib/models/order");
await connectToDatabase();
const o = await Order.findOne({ publicReference: "KL-PBVCXYJSL847GY2X" })
  .select(
    "paymentStatus fulfilmentStatus customerId razorpayOrderId razorpayPaymentId totalPaise lines.name lines.quantity lines.sku address.city",
  )
  .lean();
const paidWithCustomerId = await Order.countDocuments({
  customerId: { $exists: true, $ne: null },
  paymentStatus: "paid",
});
const out = {
  payment: o?.paymentStatus ?? null,
  fulfilment: o?.fulfilmentStatus ?? null,
  hasCustomerId: Boolean(o?.customerId),
  rzpOrderPrefix: o?.razorpayOrderId ? String(o.razorpayOrderId).slice(0, 14) : null,
  rzpPayPrefix: o?.razorpayPaymentId ? String(o.razorpayPaymentId).slice(0, 10) : null,
  totalPaise: o?.totalPaise ?? null,
  lines: (o?.lines || []).map((l) => ({ name: l.name, qty: l.quantity, sku: l.sku })),
  city: o?.address?.city ?? null,
  paidWithCustomerId,
};
writeFileSync("docs/phase3-1-order-db.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
await disconnectDatabase();
