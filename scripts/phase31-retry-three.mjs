import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const self = fileURLToPath(import.meta.url);
const already =
  process.env.PHASE31_R3_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_R3_LOADER: "1" }, stdio: "inherit" },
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
const targets = {
  chinar: "Chinar Wrap",
  gulab: "Gulab Sozni Stole",
  sheen: "Sheen Everyday Shawl",
};

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Product } = await import("@/lib/models/product");
await connectToDatabase();
const before = await Product.find({ slug: { $in: Object.keys(targets) } })
  .select("slug active status name")
  .lean();
await Product.updateMany(
  { slug: { $in: Object.keys(targets) } },
  { $set: { active: true, status: "active", updatedAt: new Date() } },
);
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", restore: true }),
  signal: AbortSignal.timeout(90_000),
});

const results = [];
for (const [slug, name] of Object.entries(targets)) {
  let best = null;
  for (let attempt = 1; attempt <= 6; attempt++) {
    const t0 = performance.now();
    const res = await fetch(`${base}/products/${slug}?warm=${attempt}-${Date.now()}`, {
      cache: "no-store",
      headers: { "cache-control": "no-cache", pragma: "no-cache" },
      signal: AbortSignal.timeout(90_000),
    });
    const text = await res.text();
    const title = (text.match(/<title>([^<]*)/) || [])[1] || "";
    const hasPrice = />Price</.test(text) || text.includes('"children":"Price"');
    const row = {
      slug,
      attempt,
      status: res.status,
      ms: Math.round(performance.now() - t0),
      title,
      hasPrice,
      titleHasName: title.includes(name),
      loadingOnly: /Loading this shawl/i.test(text) && !hasPrice,
      contentLen: text.length,
      err1101: /Error 1101|code had hung/i.test(text),
    };
    results.push(row);
    console.log(JSON.stringify(row));
    if (row.hasPrice && row.titleHasName && !row.err1101) {
      best = row;
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!best) {
    console.log(JSON.stringify({ slug, ok: false }));
  } else {
    console.log(JSON.stringify({ slug, ok: true, attempt: best.attempt }));
  }
}

// restore
for (const row of before) {
  await Product.updateOne(
    { slug: row.slug },
    { $set: { active: row.active, status: row.status ?? "archived", name: row.name, updatedAt: new Date() } },
  );
}
await fetch(`${base}/api/preview/invalidation-experiment`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mode: "tag", restore: true }),
  signal: AbortSignal.timeout(90_000),
}).catch(() => null);

await disconnectDatabase();
writeFileSync(path.join(root, "docs/phase3-1-retry-three.json"), JSON.stringify({ results }, null, 2));
const passed = Object.keys(targets).filter((slug) =>
  results.some((r) => r.slug === slug && r.hasPrice && r.titleHasName),
).length;
console.log(JSON.stringify({ passed, total: Object.keys(targets).length }));
process.exit(passed === Object.keys(targets).length ? 0 : 1);
