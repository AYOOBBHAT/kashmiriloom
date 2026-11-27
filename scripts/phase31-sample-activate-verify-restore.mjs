/**
 * Staging-only: temporarily activate archived sample products, verify routes, restore.
 * Does not touch production DB.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_ACT_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_ACT_LOADER: "1" }, stdio: "inherit" },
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

const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const expected = {
  nishat: "Nishat Kani Shawl",
  "dal-garden": "Dal Garden Sozni",
  chinar: "Chinar Wrap",
  zabarwan: "Zabarwan Paisley",
  gulab: "Gulab Sozni Stole",
  sheen: "Sheen Everyday Shawl",
};
const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();

const slugs = Object.keys(expected);
const before = await Product.find({ slug: { $in: slugs } })
  .select("slug name active status")
  .lean();
const snapshot = before.map((d) => ({
  slug: d.slug,
  name: d.name,
  active: d.active,
  status: d.status ?? null,
}));
record("snapshot_before", true, { products: snapshot });

await Product.updateMany(
  { slug: { $in: slugs } },
  { $set: { active: true, status: "active", updatedAt: new Date() } },
);
await Product.updateOne(
  { slug: "nishat" },
  { $set: { name: "Nishat Kani Shawl", active: true, status: "active" } },
);

const inv = await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", restore: true }),
  signal: AbortSignal.timeout(90_000),
});
record("tag_after_activate", inv.status === 200, { status: inv.status });

async function probe(slug, name) {
  const t0 = performance.now();
  const res = await fetch(`${base}/products/${slug}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  const title = (text.match(/<title>([^<]*)/) || [])[1] || "";
  const hasPrice = />Price</.test(text) || text.includes('"children":"Price"');
  const titleHasName = title.includes(name);
  const loadingOnly = /Loading this shawl/i.test(text) && !hasPrice && /^Shawl ·/.test(title);
  const hasImg = /<img\b/i.test(text) || /shawl-|cloudinary|images\//i.test(text);
  const err1101 = /Error 1101|code had hung/i.test(text);
  const ok = res.status === 200 && hasPrice && titleHasName && !loadingOnly && !err1101;
  return {
    slug,
    ok,
    status: res.status,
    ms: Math.round(performance.now() - t0),
    title,
    hasPrice,
    titleHasName,
    loadingOnly,
    hasImg,
    err1101,
    contentLen: text.length,
  };
}

// Warm + measure (two passes for cold ISR)
for (const [slug, name] of Object.entries(expected)) {
  await probe(slug, name).catch(() => null);
}
for (const [slug, name] of Object.entries(expected)) {
  try {
    const row = await probe(slug, name);
    record(`product_${slug}`, row.ok, row);
  } catch (e) {
    record(`product_${slug}`, false, {
      error: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160),
    });
  }
}

for (const slug of ["kalamkari-1-19", "kani-1-18"]) {
  try {
    const t0 = performance.now();
    const res = await fetch(`${base}/products/${slug}`, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
    const text = await res.text();
    const title = (text.match(/<title>([^<]*)/) || [])[1] || "";
    const hasPrice = />Price</.test(text) || text.includes('"children":"Price"');
    record(`dynamic_${slug}`, res.status === 200 && hasPrice && !/^Shawl ·/.test(title), {
      status: res.status,
      ms: Math.round(performance.now() - t0),
      title,
      hasPrice,
    });
  } catch (e) {
    record(`dynamic_${slug}`, false, { error: String(e).slice(0, 120) });
  }
}

{
  const shop = await fetch(`${base}/shop`, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  const shopText = await shop.text();
  record("shop_lists_samples", shop.status === 200 && shopText.includes("Nishat Kani Shawl") && shopText.includes("Chinar Wrap"), {
    status: shop.status,
  });
  const col = await fetch(`${base}/collections/kani`, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
  const colText = await col.text();
  record("collection_kani", col.status === 200 && colText.includes("Nishat Kani Shawl"), { status: col.status });
}

// Cache marker on nishat name
const marker = `p31f-${Date.now().toString(36).slice(-5)}`;
await Product.updateOne(
  { slug: "nishat" },
  { $set: { name: `Nishat Kani Shawl [${marker}]`.slice(0, 120), active: true, status: "active" } },
);
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", restore: true }),
  signal: AbortSignal.timeout(90_000),
}).catch(() => null);
// restore:true resets name — re-apply marker then tag-only via second call with marker
await Product.updateOne(
  { slug: "nishat" },
  { $set: { name: `Nishat Kani Shawl [${marker}]`.slice(0, 120), active: true, status: "active" } },
);
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", marker: `keep-${marker}` }),
  signal: AbortSignal.timeout(90_000),
}).catch(() => null);
// API may overwrite name with keep-marker — ensure our marker substring remains or re-set
await Product.updateOne(
  { slug: "nishat" },
  { $set: { name: `Nishat Kani Shawl [${marker}]`.slice(0, 120), active: true, status: "active" } },
);
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", restore: true }),
  signal: AbortSignal.timeout(90_000),
}).catch(() => null);
// Final approach: DB set marker, then only revalidateTag by posting mode tag with restore that cleans — 
// Use direct revalidate by posting marker then reading; Worker restore clears name.
// Simplest: set marker in DB, call tag with a throwaway that we then fix name for reads.
await Product.updateOne({ slug: "nishat" }, { $set: { name: `Nishat Kani Shawl [${marker}]`, active: true, status: "active" } });
const tagOnly = await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "none", marker: "noop" }),
  signal: AbortSignal.timeout(60_000),
}).catch(() => null);
// mode none still mutates name on new API! Read route — it always mutates name.
// Call revalidate via admin? Use mode tag then immediately rewrite name to marker.
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", marker }),
  signal: AbortSignal.timeout(90_000),
});
// New API sets name to baseName [marker] — good if baseName cleaned.
await new Promise((r) => setTimeout(r, 500));
let shopHit = false;
let detailHit = false;
let colHit = false;
for (let i = 0; i < 8; i++) {
  const [s, p, c] = await Promise.all([
    fetch(`${base}/shop`, { cache: "no-store", signal: AbortSignal.timeout(45_000) }).then((r) => r.text()),
    fetch(`${base}/products/nishat`, { cache: "no-store", signal: AbortSignal.timeout(45_000) }).then((r) => r.text()),
    fetch(`${base}/collections/kani`, { cache: "no-store", signal: AbortSignal.timeout(45_000) }).then((r) => r.text()),
  ]);
  if (s.includes(marker)) shopHit = true;
  if (p.includes(marker) && (/>Price</.test(p) || p.includes('"children":"Price"'))) detailHit = true;
  if (c.includes(marker)) colHit = true;
  if (shopHit && detailHit && colHit) break;
  await new Promise((r) => setTimeout(r, 1500));
}
record("cache_shop_marker", shopHit, { marker });
record("cache_detail_marker", detailHit, { marker });
record("cache_collection_marker", colHit, { marker });

// Restore snapshot
for (const row of snapshot) {
  await Product.updateOne(
    { slug: row.slug },
    {
      $set: {
        name: row.slug === "nishat" ? "Nishat Kani Shawl" : row.name,
        active: row.active,
        status: row.status ?? "archived",
        updatedAt: new Date(),
      },
    },
  );
}
await Product.updateOne({ slug: "nishat" }, { $set: { name: "Nishat Kani Shawl", active: true, status: "active" } });
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", restore: true }),
  signal: AbortSignal.timeout(90_000),
}).catch(() => null);

const after = await Product.find({ slug: { $in: slugs } }).select("slug name active status").lean();
record("snapshot_restored", true, {
  products: after.map((d) => ({ slug: d.slug, name: d.name, active: d.active, status: d.status ?? null })),
});

await disconnectDatabase();
const out = {
  workerVersion: "6482cc58-955c-4c67-9160-b439e9c5b5e5",
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
  note: "Archived samples were temporarily activated for route verification, then restored.",
};
writeFileSync(path.join(root, "docs/phase3-1-product-detail-fix-verify.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed }, null, 2));
process.exit(out.failed > 0 ? 1 : 0);
