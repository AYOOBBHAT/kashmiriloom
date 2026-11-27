/**
 * Focused reconnect-mutex regression against staging Atlas.
 * Run: node --conditions=react-server --experimental-strip-types --import ./scripts/register.mjs ./scripts/phase2e-mongo-reconnect-mutex.mjs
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
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[t.slice(0, i).trim()] ??= v;
  }
}
load(path.join(root, ".dev.vars"));
load("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars");
process.env.PREVIEW_STAGING_GUARD = "1";

const dbName = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(process.env.MONGODB_URI || "")?.[1];
if (dbName !== "kashmiriloom-preview") {
  console.error(JSON.stringify({ ok: false, error: "refusing non-staging", dbName }));
  process.exit(1);
}

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

async function ping() {
  await mongoose.connection.db.admin().command({ ping: 1 });
}

await connectToDatabase();
record("mutex_initial", connectionIsUsable(mongoose), { readyState: mongoose.connection.readyState });

// Force topology drop
await mongoose.connection.getClient().close(true);
record("mutex_after_close_unusable", !connectionIsUsable(mongoose), {
  readyState: mongoose.connection.readyState,
  usable: connectionIsUsable(mongoose),
});

// Simultaneous recoveries must share one reconnect
const started = Date.now();
const parallel = await Promise.all(
  Array.from({ length: 6 }, async (_, i) => {
    const t0 = Date.now();
    try {
      await withDatabaseRetry(async () => {
        await ping();
      });
      return { i, ok: true, ms: Date.now() - t0 };
    } catch (error) {
      return {
        i,
        ok: false,
        ms: Date.now() - t0,
        errorName: error instanceof Error ? error.name : "Unknown",
        errorMessage: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120),
      };
    }
  }),
);
record("mutex_simultaneous_recover", parallel.every((r) => r.ok), {
  wallMs: Date.now() - started,
  okCount: parallel.filter((r) => r.ok).length,
  durations: parallel.map((r) => r.ms),
  failures: parallel.filter((r) => !r.ok),
});

await withDatabaseRetry(async () => {
  await mongoose.connection.db.collection("products").find({}).limit(1).toArray();
});
record("mutex_query_after_reconnect", true, { usable: connectionIsUsable(mongoose) });

// Second topology drop + recover
await mongoose.connection.getClient().close(true);
await withDatabaseRetry(async () => {
  await ping();
});
record("mutex_second_drop_recover", connectionIsUsable(mongoose), {
  usable: connectionIsUsable(mongoose),
});

await disconnectDatabase();
const summary = { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
writeFileSync(path.join(root, "docs", "phase2e-mongo-reconnect-mutex.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
