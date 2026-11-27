import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import path from "node:path";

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
const preview = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const mongoPkg = readdirSync(path.join(preview, "node_modules", ".pnpm")).find((n) => n.startsWith("mongodb@"));
const requireMongo = createRequire(
  path.join(preview, "node_modules", ".pnpm", mongoPkg, "node_modules", "mongodb", "package.json"),
);
const { MongoClient } = requireMongo("mongodb");
const uri = process.env.MONGODB_URI;
const dbName = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri)?.[1];
const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8_000 });
await client.connect();
const products = await client
  .db(dbName)
  .collection("products")
  .find({ active: true, status: "active", stockQuantity: { $gte: 1 } })
  .project({ slug: 1, name: 1, pricePaise: 1, stockQuantity: 1 })
  .sort({ pricePaise: 1 })
  .limit(10)
  .toArray();
console.log(
  JSON.stringify(
    products.map((p) => ({
      slug: p.slug,
      pricePaise: p.pricePaise,
      priceInr: (p.pricePaise / 100).toFixed(2),
      stock: p.stockQuantity,
    })),
    null,
    2,
  ),
);
await client.close();
