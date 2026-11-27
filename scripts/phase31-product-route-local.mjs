/**
 * Local staging call of getPublicProductRoute (no Worker). Isolates data vs runtime hang.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_ROUTE_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_ROUTE_LOADER: "1" }, stdio: "inherit" },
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
process.env.OPEN_NEXT_ORIGIN = JSON.stringify({ default: "https://kashmiriloom-preview.kashmiriloom.workers.dev" });

function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
if (dbNameFromUri(process.env.MONGODB_URI || "") !== "kashmiriloom-preview") {
  console.error("staging only");
  process.exit(1);
}

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { getPublicProductRoute, getProductBySlug, withCatalogue } = await import("@/lib/products/repository");
const { Product } = await import("@/lib/models/product");
const { shouldSkipCatalogueImageMeasure } = await import("@/lib/catalogue/worker-image-measure");

await connectToDatabase();
const slug = "nishat";
const doc = await Product.findOne({ slug }).select("active status name images slug sku").lean();
const t0 = performance.now();
const bySlug = await getProductBySlug(slug);
const t1 = performance.now();
const route = await getPublicProductRoute(slug);
const t2 = performance.now();
const wrapped = await withCatalogue(() => getPublicProductRoute(slug));
const t3 = performance.now();

const out = {
  db: "kashmiriloom-preview",
  skipImageMeasure: shouldSkipCatalogueImageMeasure(),
  doc: {
    active: doc?.active ?? null,
    status: doc?.status ?? null,
    name: doc?.name ?? null,
    sku: doc?.sku ?? null,
    imageCount: Array.isArray(doc?.images) ? doc.images.length : 0,
  },
  getProductBySlugMs: Math.round(t1 - t0),
  getProductBySlugOk: Boolean(bySlug),
  getPublicProductRouteMs: Math.round(t2 - t1),
  routeKind: route?.kind ?? null,
  routeName: route?.kind === "product" ? route.product.name : null,
  routeImageCount: route?.kind === "product" ? route.product.images.length : null,
  withCatalogueMs: Math.round(t3 - t2),
  withCatalogueOk: wrapped.ok,
  withCatalogueKind: wrapped.ok ? wrapped.data.kind : null,
};
writeFileSync(path.join(root, "docs/phase3-1-product-route-local.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await disconnectDatabase();
