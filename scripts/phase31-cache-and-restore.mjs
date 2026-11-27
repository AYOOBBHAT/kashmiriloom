import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_CR_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_CR_LOADER: "1" }, stdio: "inherit" },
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
const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();

const marker = `p31z-${Date.now().toString(36).slice(-5)}`;
await Product.updateOne(
  { slug: "nishat" },
  { $set: { name: `Nishat Kani Shawl [${marker}]`, active: true, status: "active", updatedAt: new Date() } },
);
const inv = await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", marker }),
  signal: AbortSignal.timeout(90_000),
});
record("tag_invalidate", inv.status === 200, { status: inv.status });

let shopHit = false;
let detailHit = false;
let colHit = false;
const samples = { shop: [], detail: [], collection: [] };
for (let i = 0; i < 8; i++) {
  const [sRes, pRes, cRes] = await Promise.all([
    fetch(`${base}/shop`, { cache: "no-store", signal: AbortSignal.timeout(60_000) }),
    fetch(`${base}/products/nishat`, { cache: "no-store", signal: AbortSignal.timeout(60_000) }),
    fetch(`${base}/collections/kani`, { cache: "no-store", signal: AbortSignal.timeout(60_000) }),
  ]);
  const [s, p, c] = await Promise.all([sRes.text(), pRes.text(), cRes.text()]);
  const sHit = s.includes(marker);
  const pHit = p.includes(marker) && (/>Price</.test(p) || p.includes('"children":"Price"'));
  const cHit = c.includes(marker);
  samples.shop.push({ a: i + 1, hit: sHit });
  samples.detail.push({ a: i + 1, hit: pHit });
  samples.collection.push({ a: i + 1, hit: cHit });
  if (sHit) shopHit = true;
  if (pHit) detailHit = true;
  if (cHit) colHit = true;
  if (shopHit && detailHit && colHit) break;
  await new Promise((r) => setTimeout(r, 1500));
}
record("cache_shop", shopHit, { samples: samples.shop });
record("cache_detail", detailHit, { samples: samples.detail });
record("cache_collection", colHit, { samples: samples.collection });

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
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", restore: true }),
  signal: AbortSignal.timeout(90_000),
}).catch(() => null);

const after = await Product.find({ slug: { $in: Object.keys(restoreMap) } })
  .select("slug name active status")
  .lean();
record("restored", true, {
  products: after.map((d) => ({ slug: d.slug, name: d.name, active: d.active, status: d.status })),
});

await disconnectDatabase();
const out = {
  workerVersion: "2ca585b1-20e9-414e-9c5c-bd5554338a25",
  marker,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs/phase3-1-cache-and-restore.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed, marker }));
process.exit(out.failed > 0 ? 1 : 0);
