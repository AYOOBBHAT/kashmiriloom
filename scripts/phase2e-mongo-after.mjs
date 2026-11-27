/**
 * Phase 2E after-fix: prove stale topology is detected and reconnect works
 * without changing pool sizes. Staging Atlas only.
 *
 * Run: node --conditions=react-server --experimental-strip-types --import ./scripts/register.mjs ./scripts/phase2e-mongo-after.mjs
 */
import mongoose from "mongoose";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  connectToDatabase,
  connectionIsUsable,
  disconnectDatabase,
  withDatabaseRetry,
} from "@/lib/mongodb";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function load(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[k] ??= v;
  }
}
load(path.join(root, ".dev.vars"));
load("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars");

process.env.PREVIEW_STAGING_GUARD = "1";
process.env.PREVIEW_MONGO_DIAG = "1";

const uri = process.env.MONGODB_URI?.trim() || "";
const dbName = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri)?.[1] || "";
if (dbName !== "kashmiriloom-preview") {
  console.error(JSON.stringify({ ok: false, error: "refusing non-staging", dbName }));
  process.exit(1);
}

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const t0 = Date.now();
await connectToDatabase();
record("after_initial_connect", true, { ms: Date.now() - t0, usable: connectionIsUsable(mongoose) });

await withDatabaseRetry(async () => {
  await mongoose.connection.db.admin().command({ ping: 1 });
});
record("after_warm_ping", true, {});

const client = mongoose.connection.getClient();
await client.close(true);
record("after_forced_close", true, {
  readyState: mongoose.connection.readyState,
  usable: connectionIsUsable(mongoose),
  topology: Boolean(client.topology),
});

const recoverStarted = Date.now();
await withDatabaseRetry(async () => {
  await mongoose.connection.db.admin().command({ ping: 1 });
});
record("after_auto_recover_ping", true, {
  ms: Date.now() - recoverStarted,
  usable: connectionIsUsable(mongoose),
});

const concurrent = await Promise.all(
  Array.from({ length: 8 }, async (_, i) => {
    const started = Date.now();
    try {
      await withDatabaseRetry(async () => {
        await mongoose.connection.db.collection("products").find({ active: true }).limit(1).toArray();
      });
      return { i, ok: true, ms: Date.now() - started };
    } catch (error) {
      return {
        i,
        ok: false,
        ms: Date.now() - started,
        errorName: error instanceof Error ? error.name : "Unknown",
        errorMessage: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120),
      };
    }
  }),
);
record("after_concurrent_reads", concurrent.every((r) => r.ok), {
  okCount: concurrent.filter((r) => r.ok).length,
  failCount: concurrent.filter((r) => !r.ok).length,
  durations: concurrent.map((r) => r.ms),
  failures: concurrent.filter((r) => !r.ok),
});

await disconnectDatabase();
const summary = {
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs", "phase2e-mongo-after.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
