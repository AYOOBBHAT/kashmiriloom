import { existsSync, readFileSync } from "node:fs";
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";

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
const { MongoClient, ObjectId } = requireMongo("mongodb");
const client = new MongoClient(uri, { maxPoolSize: 2 });
await client.connect();
try {
  const id = new ObjectId("6ad84e7cd6e0594cb5ded5df");
  await client.db("kashmiriloom-preview").collection("products").updateOne(
    { _id: id },
    {
      $set: {
        name: "Nishat Kani Shawl",
        status: "active",
        active: true,
        updatedAt: new Date(),
      },
    },
  );
  const doc = await client.db("kashmiriloom-preview").collection("products").findOne(
    { _id: id },
    { projection: { name: 1, active: 1, status: 1 } },
  );
  console.log(JSON.stringify(doc));
} finally {
  await client.close();
}
