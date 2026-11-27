import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";

const previewRoot = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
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
load(`${previewRoot}/.dev.vars`);

const mongoPkg = readdirSync(`${previewRoot}/node_modules/.pnpm`).find((n) => n.startsWith("mongodb@"));
const requireMongo = createRequire(
  `${previewRoot}/node_modules/.pnpm/${mongoPkg}/node_modules/mongodb/package.json`,
);
const { MongoClient, ObjectId } = requireMongo("mongodb");
const uri = process.env.MONGODB_URI || "";
const dbName = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri)?.[1] || "";
if (dbName !== "kashmiriloom-preview") throw new Error(`refusing ${dbName}`);

const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8000 });
await client.connect();
const doc = await client
  .db(dbName)
  .collection("products")
  .findOne({ _id: new ObjectId("6ad84e7cd6e0594cb5ded5df") }, { projection: { shortDescription: 1 } });
await client.close();
const marker = (String(doc?.shortDescription || "").match(/\[p2f-inv-tag-[^\]]+\]/) || [])[0] || null;

await new Promise((r) => setTimeout(r, 3000));
const samples = [];
for (let i = 0; i < 3; i++) {
  const t0 = performance.now();
  const res = await fetch("https://kashmiriloom-preview.kashmiriloom.workers.dev/shop", {
    cache: "no-store",
    signal: AbortSignal.timeout(45000),
  });
  const html = await res.text();
  samples.push({
    status: res.status,
    ms: Math.round(performance.now() - t0),
    hasMarker: Boolean(marker && html.includes(marker)),
  });
  await new Promise((r) => setTimeout(r, 1500));
}
const out = { marker, samples, eventual: samples.some((s) => s.hasMarker) };
writeFileSync("docs/phase2f-cache-eventual.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
