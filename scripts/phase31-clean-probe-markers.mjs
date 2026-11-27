import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_CLEAN_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_CLEAN_LOADER: "1" }, stdio: "inherit" },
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

const MARKER_RE = /\s*\[[pP](?:31|2[fF])[^\]]*\]\s*/g;
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();
const PRODUCT_ID = "6ad84e7cd6e0594cb5ded5df";
const doc = await Product.findById(PRODUCT_ID).select("name shortDescription").lean();
const name = String(doc?.name || "")
  .replace(MARKER_RE, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, 120);
const shortDescription = String(doc?.shortDescription || "")
  .replace(MARKER_RE, " ")
  .replace(/\s*\[inv-[^\]]+\]\s*/gi, " ")
  .replace(/\s*\[p31-restored\]\s*/gi, " ")
  .replace(/\s+/g, " ")
  .trim();
await Product.updateOne(
  { _id: PRODUCT_ID },
  { $set: { name, shortDescription, status: "active", active: true, updatedAt: new Date() } },
);
console.log(JSON.stringify({ cleaned: true, name, shortLen: shortDescription.length }));
await disconnectDatabase();
