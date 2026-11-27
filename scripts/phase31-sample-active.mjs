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
const client = new MongoClient(uri, { maxPoolSize: 2 });
await client.connect();
try {
  const slugs = ["nishat", "dal-garden", "chinar", "zabarwan", "gulab", "sheen"];
  const docs = await client
    .db("kashmiriloom-preview")
    .collection("products")
    .find({ slug: { $in: slugs } })
    .project({ slug: 1, name: 1, active: 1, status: 1, stockQuantity: 1 })
    .toArray();
  const bySlug = Object.fromEntries(docs.map((d) => [d.slug, d]));
  const out = slugs.map((slug) => ({
    slug,
    found: Boolean(bySlug[slug]),
    name: bySlug[slug]?.name ?? null,
    active: bySlug[slug]?.active ?? null,
    status: bySlug[slug]?.status ?? null,
    stock: bySlug[slug]?.stockQuantity ?? null,
  }));
  writeFileSync(path.join(root, "docs/phase3-1-sample-active.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
} finally {
  await client.close();
}
