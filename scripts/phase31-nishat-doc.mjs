import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
const uri = process.env.MONGODB_URI || "";
if (!/\/kashmiriloom-preview(\?|$)/.test(uri)) {
  console.error("staging only");
  process.exit(1);
}
const previewRoot = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const mongoPkg = readdirSync(`${previewRoot}/node_modules/.pnpm`).find((n) => n.startsWith("mongodb@"));
const requireMongo = createRequire(`${previewRoot}/node_modules/.pnpm/${mongoPkg}/node_modules/mongodb/package.json`);
const { MongoClient } = requireMongo("mongodb");
const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8000 });
await client.connect();
try {
  const p = await client.db("kashmiriloom-preview").collection("products").findOne(
    { slug: "nishat" },
    { projection: { name: 1, active: 1, status: 1, sku: 1, images: 1, descriptionDocument: 1, variantGroup: 1, previousSlugs: 1 } },
  );
  const sozni = await client
    .db("kashmiriloom-preview")
    .collection("products")
    .find({ active: true, slug: { $nin: ["nishat", "dal-garden", "chinar", "zabarwan", "gulab", "sheen"] } })
    .project({ slug: 1, name: 1, images: 1 })
    .limit(5)
    .toArray();
  const out = {
    nishat: {
      name: p?.name ?? null,
      active: p?.active ?? null,
      status: p?.status ?? null,
      sku: p?.sku ?? null,
      imageCount: Array.isArray(p?.images) ? p.images.length : 0,
      imageHosts: [...new Set((p?.images || []).map((i) => String(i.url || "").slice(0, 40)))],
      hasDescDoc: Boolean(p?.descriptionDocument),
      variantGroup: p?.variantGroup ?? null,
      previousSlugs: p?.previousSlugs || [],
    },
    nonSampleActive: sozni.map((d) => ({ slug: d.slug, name: d.name, images: (d.images || []).length })),
  };
  writeFileSync(path.join(root, "docs/phase3-1-nishat-doc.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
} finally {
  await client.close();
}
