/**
 * Post-deploy verification: sample + dynamic product routes, shop, collection, tag cache.
 * Staging DB only for tag mutate/restore.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_VERIFY_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_VERIFY_LOADER: "1" }, stdio: "inherit" },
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
const PRODUCT_ID = "6ad84e7cd6e0594cb5ded5df";
const MARKER_RE = /\s*\[[pP](?:31|2[fF])[^\]]*\]\s*/g;
const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

async function fetchHtml(pathname, timeoutMs = 60_000) {
  const t0 = performance.now();
  const res = await fetch(base + pathname, {
    cache: "no-store",
    headers: { "cache-control": "no-cache" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  return { res, text, ms: Math.round(performance.now() - t0) };
}

function analyzeProduct(text, expectedName) {
  const title = (text.match(/<title>([^<]*)/) || [])[1] || "";
  const hasPrice = />Price</.test(text) || text.includes('"children":"Price"');
  const hasName = expectedName ? text.includes(expectedName) : false;
  const titleHasName = expectedName ? title.includes(expectedName) : false;
  const genericTitle = /^Shawl ·/.test(title);
  const loadingOnly =
    /Loading this shawl/i.test(text) && !hasPrice && genericTitle;
  const hasImg =
    /<img\b/i.test(text) ||
    text.includes('"img"') ||
    /shawl-|cloudinary|images\//i.test(text);
  const err1101 = /Error 1101|code had hung|Worker exceeded/i.test(text);
  const incomplete = !hasPrice || genericTitle || !titleHasName;
  return {
    title,
    hasPrice,
    hasName,
    titleHasName,
    genericTitle,
    loadingOnly,
    hasImg,
    err1101,
    incomplete,
    contentLen: text.length,
  };
}

const expected = {
  nishat: "Nishat Kani Shawl",
  "dal-garden": "Dal Garden Sozni",
  chinar: "Chinar Wrap",
  zabarwan: "Zabarwan Paisley",
  gulab: "Gulab Sozni Stole",
  sheen: "Sheen Everyday Shawl",
};

for (const [slug, name] of Object.entries(expected)) {
  try {
    const { res, text, ms } = await fetchHtml(`/products/${slug}`);
    const a = analyzeProduct(text, name);
    record(`product_${slug}`, !a.incomplete && res.status === 200 && !a.err1101 && !a.loadingOnly, {
      status: res.status,
      ms,
      ...a,
      postponed: res.headers.get("x-nextjs-postponed"),
    });
  } catch (e) {
    record(`product_${slug}`, false, {
      error: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160),
    });
  }
}

for (const slug of ["kalamkari-1-19", "kani-1-18"]) {
  try {
    const { res, text, ms } = await fetchHtml(`/products/${slug}`);
    const title = (text.match(/<title>([^<]*)/) || [])[1] || "";
    const hasPrice = />Price</.test(text) || text.includes('"children":"Price"');
    const ok = res.status === 200 && hasPrice && !/^Shawl ·/.test(title);
    record(`dynamic_${slug}`, ok, {
      status: res.status,
      ms,
      title,
      hasPrice,
      contentLen: text.length,
      err1101: /Error 1101|code had hung/i.test(text),
    });
  } catch (e) {
    record(`dynamic_${slug}`, false, {
      error: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160),
    });
  }
}

{
  const shop = await fetchHtml("/shop");
  record("shop_ok", shop.res.status === 200 && shop.text.includes("Nishat Kani Shawl"), {
    status: shop.res.status,
    ms: shop.ms,
    nishat: shop.text.includes("Nishat Kani Shawl"),
  });
  const col = await fetchHtml("/collections/kani");
  record("collection_kani_ok", col.res.status === 200 && col.text.includes("Nishat Kani Shawl"), {
    status: col.res.status,
    ms: col.ms,
    nishat: col.text.includes("Nishat Kani Shawl"),
  });
}

// Tag invalidation with name marker
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();
const existing = await Product.findById(PRODUCT_ID).select("name slug category shortDescription").lean();
const baseName = String(existing?.name || "Nishat Kani Shawl")
  .replace(MARKER_RE, " ")
  .replace(/\s+/g, " ")
  .trim();
const marker = `p31v-${Date.now().toString(36).slice(-5)}`;
const markedName = `${baseName} [${marker}]`.slice(0, 120);
await Product.updateOne(
  { _id: PRODUCT_ID },
  { $set: { name: markedName, status: "active", active: true, updatedAt: new Date() } },
);
const inv = await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", marker: `inv-${marker}` }),
  signal: AbortSignal.timeout(90_000),
});
const invJson = await inv.json().catch(() => ({}));
record("tag_invalidate", inv.status === 200 && Boolean(invJson.ok), {
  status: inv.status,
  writeMs: invJson.writeMs ?? null,
});

async function waitFor(pathname, pred, attempts = 8) {
  const samples = [];
  for (let i = 0; i < attempts; i++) {
    const { res, text, ms } = await fetchHtml(pathname);
    const hit = pred(text);
    samples.push({ a: i + 1, status: res.status, ms, hit });
    if (hit && res.status === 200) return { ok: true, samples, firstHitAttempt: i + 1 };
    await new Promise((r) => setTimeout(r, 1500));
  }
  return { ok: false, samples, firstHitAttempt: null };
}

const shopMark = await waitFor("/shop", (t) => t.includes(marker));
record("shop_cache_name_marker", shopMark.ok, {
  firstHitAttempt: shopMark.firstHitAttempt,
  samples: shopMark.samples,
});
const detailMark = await waitFor("/products/nishat", (t) => {
  const a = analyzeProduct(t, markedName);
  return t.includes(marker) && a.hasPrice && a.titleHasName;
});
record("product_detail_cache_name_marker", detailMark.ok, {
  firstHitAttempt: detailMark.firstHitAttempt,
  samples: detailMark.samples,
});
const colMark = await waitFor("/collections/kani", (t) => t.includes(marker));
record("collection_cache_name_marker", colMark.ok, {
  firstHitAttempt: colMark.firstHitAttempt,
  samples: colMark.samples,
});

// Restore
const after = await Product.findById(PRODUCT_ID).select("name shortDescription").lean();
const finalName = String(after?.name || baseName)
  .replace(MARKER_RE, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, 120);
const finalShort = String(after?.shortDescription || "")
  .replace(MARKER_RE, " ")
  .replace(/\s*\[inv-[^\]]+\]\s*/gi, " ")
  .replace(/\s+/g, " ")
  .trim();
await Product.updateOne(
  { _id: PRODUCT_ID },
  {
    $set: {
      name: finalName || baseName,
      shortDescription: finalShort,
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
const cleaned = await Product.findById(PRODUCT_ID).select("name shortDescription").lean();
const cleanName = String(cleaned?.name || "")
  .replace(MARKER_RE, " ")
  .replace(/\s+/g, " ")
  .trim();
const cleanShort = String(cleaned?.shortDescription || "")
  .replace(MARKER_RE, " ")
  .replace(/\s*\[inv-[^\]]+\]\s*/gi, " ")
  .replace(/\s*\[p31-restored\]\s*/gi, " ")
  .replace(/\s+/g, " ")
  .trim();
await Product.updateOne(
  { _id: PRODUCT_ID },
  { $set: { name: cleanName || baseName, shortDescription: cleanShort, status: "active", active: true } },
);
record("restore_staging_product", cleanName === baseName || cleanName === "Nishat Kani Shawl", {
  name: cleanName,
});
await disconnectDatabase();

const out = {
  marker,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs/phase3-1-product-detail-verify.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed, marker }, null, 2));
process.exit(out.failed > 0 ? 1 : 0);
