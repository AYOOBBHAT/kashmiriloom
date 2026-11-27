import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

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
const dbName = /\/([^/?]+)(\?|$)/.exec(uri)?.[1];
const mongoPkg = readdirSync(path.join(root, "node_modules", ".pnpm")).find((n) => n.startsWith("mongodb@"));
const req = createRequire(path.join(root, "node_modules", ".pnpm", mongoPkg, "node_modules", "mongodb", "package.json"));
const { MongoClient } = req("mongodb");
const client = new MongoClient(uri, { maxPoolSize: 2 });
await client.connect();
const db = client.db(dbName);
const bySlug = await db.collection("products").find({ slug: "nishat" }).project({ slug: 1, active: 1, stockQuantity: 1, name: 1 }).toArray();
const sample = await db.collection("products").find({}).project({ slug: 1, active: 1 }).limit(5).toArray();
console.log(JSON.stringify({ dbName, bySlug, sample, count: await db.collection("products").countDocuments() }, null, 2));
await client.close();
