/**
 * Phase 3.1 remediation — tag-only catalogue cache probe.
 * Mutates product `name` (rendered on /shop, product detail, collections).
 * Uses Worker tag invalidation; restores original name after measurements.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_CACHE_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_CACHE_LOADER: "1" }, stdio: "inherit" },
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

const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const PRODUCT_ID = "6ad84e7cd6e0594cb5ded5df";
const MARKER_RE = /\s*\[[pP](?:31|2[fF])[^\]]*\]\s*/g;
const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
if (dbNameFromUri(process.env.MONGODB_URI || "") !== "kashmiriloom-preview") {
  console.error("staging only");
  process.exit(1);
}

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();

const existing = await Product.findById(PRODUCT_ID)
  .select("slug category name shortDescription")
  .lean();
record("staging_product_loaded", Boolean(existing?.slug && existing?.name), {
  slug: existing?.slug ?? null,
  category: existing?.category ?? null,
});
if (!existing?.slug || !existing?.name) {
  await disconnectDatabase();
  process.exit(1);
}

const marker = `p31n-${Date.now().toString(36).slice(-5)}`;
const baseName = String(existing.name).replace(MARKER_RE, " ").replace(/\s+/g, " ").trim() || existing.name;
const markedName = `${baseName} [${marker}]`.slice(0, 120);
const originalShort = existing.shortDescription ?? "";

const tMut0 = performance.now();
await Product.updateOne(
  { _id: PRODUCT_ID },
  { $set: { name: markedName, status: "active", active: true, updatedAt: new Date() } },
);
record("mutation_name_db", true, {
  ms: Math.round(performance.now() - tMut0),
  field: "name",
  marker,
});

const tInv0 = performance.now();
const mut = await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", marker: `inv-${marker}` }),
  signal: AbortSignal.timeout(90_000),
});
const mutJson = await mut.json().catch(() => ({}));
record("tag_invalidation_api", mut.status === 200 && Boolean(mutJson.ok), {
  status: mut.status,
  ms: Math.round(performance.now() - tInv0),
  writeMs: mutJson.writeMs ?? null,
  note: "Worker may still mutate shortDescription; name marker is the measured field",
});

const slug = existing.slug;
const category = existing.category;

async function waitFor(path, pred, attempts = 8, delayMs = 1500) {
  const samples = [];
  for (let i = 0; i < attempts; i++) {
    const t0 = performance.now();
    try {
      const res = await fetch(base + path, { cache: "no-store", signal: AbortSignal.timeout(45_000) });
      const text = await res.text();
      const row = {
        attempt: i + 1,
        status: res.status,
        ms: Math.round(performance.now() - t0),
        hit: pred(text),
        hung: false,
        err1101: /Error 1101|code had hung/i.test(text),
      };
      samples.push(row);
      if (row.hit && res.status === 200 && !row.err1101) {
        return { ok: true, samples, firstHitAttempt: i + 1, wallMs: samples.reduce((a, s) => a + s.ms, 0) };
      }
    } catch (e) {
      samples.push({
        attempt: i + 1,
        status: 0,
        ms: Math.round(performance.now() - t0),
        hit: false,
        hung: true,
        error: e instanceof Error ? e.message.slice(0, 120) : String(e).slice(0, 120),
      });
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return { ok: false, samples, firstHitAttempt: null };
}

const shop = await waitFor("/shop", (t) => t.includes(marker));
record("shop_reflects_name_marker", shop.ok, {
  firstHitAttempt: shop.firstHitAttempt,
  samples: shop.samples.map((s) => ({ a: s.attempt, status: s.status, ms: s.ms, hit: s.hit, hung: s.hung })),
});

const productShell = await fetch(`${base}/products/${slug}`, {
  cache: "no-store",
  signal: AbortSignal.timeout(45_000),
}).then(async (res) => {
  const text = await res.text();
  return {
    status: res.status,
    loadingStuck: /Loading this shawl/i.test(text) && !text.includes(`>${baseName}`) && !text.includes(marker),
    hasPriceLabel: />Price</.test(text) || /Price<\/p>/.test(text),
    title: (text.match(/<title>[^<]+/) || [])[0] || null,
    markerPresent: text.includes(marker),
  };
});
record("product_detail_stream_complete", !productShell.loadingStuck && productShell.status === 200, productShell);

const product = await waitFor(
  `/products/${slug}`,
  (t) => t.includes(marker) && !/Loading this shawl/i.test(t),
);
record("product_detail_reflects_name_marker", product.ok, {
  path: `/products/${slug}`,
  firstHitAttempt: product.firstHitAttempt,
  field: "name",
  note: product.ok
    ? undefined
    : "If stream is stuck on Suspense fallback, name invalidation cannot be observed on detail HTML",
  samples: product.samples.map((s) => ({ a: s.attempt, status: s.status, ms: s.ms, hit: s.hit, hung: s.hung })),
});

const collection = await waitFor(`/collections/${category}`, (t) => t.includes(marker));
record("collection_reflects_name_marker", collection.ok, {
  path: `/collections/${category}`,
  firstHitAttempt: collection.firstHitAttempt,
  samples: collection.samples.map((s) => ({ a: s.attempt, status: s.status, ms: s.ms, hit: s.hit, hung: s.hung })),
});

const current = await Product.findById(PRODUCT_ID).select("shortDescription").lean();
const cleanedShort = String(current?.shortDescription ?? originalShort)
  .replace(MARKER_RE, " ")
  .replace(/\s*\[inv-[^\]]+\]\s*/gi, " ")
  .replace(/\s*\[p31-restored\]\s*/gi, " ")
  .replace(/\s+/g, " ")
  .trim();
await Product.updateOne(
  { _id: PRODUCT_ID },
  {
    $set: {
      name: baseName.slice(0, 120),
      shortDescription: cleanedShort,
      status: "active",
      active: true,
      updatedAt: new Date(),
    },
  },
);
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", marker: "p31-restored" }),
  signal: AbortSignal.timeout(60_000),
}).catch(() => null);
// Worker API still appends a shortDescription marker on current deploy — strip again after invalidate.
const afterInv = await Product.findById(PRODUCT_ID).select("name shortDescription").lean();
const finalName = String(afterInv?.name || baseName)
  .replace(MARKER_RE, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, 120);
const finalShort = String(afterInv?.shortDescription || "")
  .replace(MARKER_RE, " ")
  .replace(/\s*\[inv-[^\]]+\]\s*/gi, " ")
  .replace(/\s*\[p31-restored\]\s*/gi, " ")
  .replace(/\s+/g, " ")
  .trim();
await Product.updateOne(
  { _id: PRODUCT_ID },
  {
    $set: {
      name: finalName || baseName.slice(0, 120),
      shortDescription: finalShort,
      status: "active",
      active: true,
      updatedAt: new Date(),
    },
  },
);
record("restore_product_name", true, { baseName: finalName || baseName, shortCleaned: finalShort.length });

await disconnectDatabase();

const out = {
  marker,
  field: "name",
  slug,
  category,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs/phase3-1-cache-probe.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed, marker, field: "name" }));
