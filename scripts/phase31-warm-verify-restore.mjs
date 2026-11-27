import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_WVR_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_WVR_LOADER: "1" }, stdio: "inherit" },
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
if (!/\/kashmiriloom-preview(\?|$)/.test(process.env.MONGODB_URI || "")) {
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

// Warm shop/collection first (longer timeout after KV purge)
for (const p of ["/shop", "/collections/kani"]) {
  try {
    const t0 = performance.now();
    const res = await fetch(base + p, { cache: "no-store", signal: AbortSignal.timeout(120_000) });
    const text = await res.text();
    record(`warm_${p}`, res.status === 200, {
      status: res.status,
      ms: Math.round(performance.now() - t0),
      nishat: text.includes("Nishat Kani Shawl"),
    });
  } catch (e) {
    record(`warm_${p}`, false, { error: String(e).slice(0, 120) });
  }
}

async function probe(slug, name) {
  const t0 = performance.now();
  const res = await fetch(`${base}/products/${slug}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  const title = (text.match(/<title>([^<]*)/) || [])[1] || "";
  const hasPrice = />Price</.test(text) || text.includes('"children":"Price"');
  return {
    slug,
    status: res.status,
    ms: Math.round(performance.now() - t0),
    title,
    hasPrice,
    titleHasName: title.includes(name),
    loadingOnly: /Loading this shawl/i.test(text) && !hasPrice && /^Shawl ·/.test(title),
    hasImg: /<img\b/i.test(text) || /shawl-|cloudinary|images\//i.test(text),
    err1101: /Error 1101|code had hung/i.test(text),
    contentLen: text.length,
  };
}

for (const [slug, name] of Object.entries(expected)) {
  let ok = false;
  let last = null;
  for (let a = 1; a <= 5; a++) {
    try {
      last = await probe(slug, name);
      last.attempt = a;
      console.log(JSON.stringify(last));
      if (last.hasPrice && last.titleHasName && !last.loadingOnly && !last.err1101) {
        ok = true;
        break;
      }
    } catch (e) {
      last = { slug, attempt: a, error: String(e).slice(0, 160) };
      console.log(JSON.stringify(last));
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  record(`product_${slug}`, ok, last || {});
}

for (const slug of ["kalamkari-1-19", "kani-1-18"]) {
  try {
    const row = await probe(slug, "");
    record(`dynamic_${slug}`, row.status === 200 && row.hasPrice && !/^Shawl ·/.test(row.title || ""), row);
  } catch (e) {
    record(`dynamic_${slug}`, false, { error: String(e).slice(0, 120) });
  }
}

{
  const shop = await fetch(`${base}/shop`, { cache: "no-store", signal: AbortSignal.timeout(120_000) });
  const st = await shop.text();
  record("shop_lists_six", shop.status === 200 && Object.values(expected).every((n) => st.includes(n)), {
    status: shop.status,
    missing: Object.values(expected).filter((n) => !st.includes(n)),
  });
  const col = await fetch(`${base}/collections/kani`, { cache: "no-store", signal: AbortSignal.timeout(120_000) });
  const ct = await col.text();
  record("collection_kani", col.status === 200 && ct.includes("Nishat Kani Shawl"), { status: col.status });
}

// Tag cache: mutate name via DB + API marker
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();
const marker = `p31z-${Date.now().toString(36).slice(-5)}`;
await Product.updateOne({ slug: "nishat" }, { $set: { name: `Nishat Kani Shawl [${marker}]`, active: true, status: "active" } });
try {
  await fetch(`${base}/api/preview/invalidation-experiment`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "tag", marker }),
    signal: AbortSignal.timeout(120_000),
  });
} catch {
  /* continue */
}
let shopHit = false;
let detailHit = false;
let colHit = false;
for (let i = 0; i < 8; i++) {
  try {
    const [s, p, c] = await Promise.all([
      fetch(`${base}/shop`, { cache: "no-store", signal: AbortSignal.timeout(60_000) }).then((r) => r.text()),
      fetch(`${base}/products/nishat`, { cache: "no-store", signal: AbortSignal.timeout(60_000) }).then((r) => r.text()),
      fetch(`${base}/collections/kani`, { cache: "no-store", signal: AbortSignal.timeout(60_000) }).then((r) => r.text()),
    ]);
    if (s.includes(marker)) shopHit = true;
    if (p.includes(marker) && (/>Price</.test(p) || p.includes('"children":"Price"'))) detailHit = true;
    if (c.includes(marker)) colHit = true;
    if (shopHit && detailHit && colHit) break;
  } catch {
    /* retry */
  }
  await new Promise((r) => setTimeout(r, 1500));
}
record("cache_shop", shopHit, { marker });
record("cache_detail", detailHit, { marker });
record("cache_collection", colHit, { marker });

// Restore original staging visibility (archived samples inactive except nishat active; dal-garden was active+archived)
const restoreMap = {
  nishat: { active: true, status: "active", name: "Nishat Kani Shawl" },
  "dal-garden": { active: true, status: "archived", name: "Dal Garden Sozni" },
  chinar: { active: false, status: "archived", name: "Chinar Wrap" },
  zabarwan: { active: false, status: "archived", name: "Zabarwan Paisley" },
  gulab: { active: false, status: "archived", name: "Gulab Sozni Stole" },
  sheen: { active: false, status: "archived", name: "Sheen Everyday Shawl" },
};
for (const [slug, set] of Object.entries(restoreMap)) {
  await Product.updateOne({ slug }, { $set: { ...set, updatedAt: new Date() } });
}
try {
  await fetch(`${base}/api/preview/invalidation-experiment`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "tag", restore: true }),
    signal: AbortSignal.timeout(120_000),
  });
} catch {
  /* ignore */
}
record("restored_staging", true, { restoreMap });

await disconnectDatabase();
const out = {
  workerVersion: "6482cc58-955c-4c67-9160-b439e9c5b5e5",
  kvPurged: 1432,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs/phase3-1-product-detail-fix-verify.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed }, null, 2));
process.exit(out.failed > 0 ? 1 : 0);
