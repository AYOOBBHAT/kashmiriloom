/**
 * Phase 2E baseline: reproduce Connection closed / stale-cache behaviour
 * against staging Atlas only. Does not change pool settings.
 */
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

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
    if (process.env[k] === undefined) process.env[k] = v;
  }
}

load(path.join(root, ".dev.vars"));
load(path.join(root, ".dev.vars.preview-db-user.tmp"));
// Prefer cf-preview secrets when running from Desktop without .dev.vars
load("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars");
load("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars.preview-db-user.tmp");

const uri = process.env.MONGODB_URI?.trim() || "";
const dbName = (() => {
  const m = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri);
  return m?.[1] || "";
})();
if (!uri || dbName !== "kashmiriloom-preview") {
  console.error(JSON.stringify({ ok: false, error: "refusing non-staging db", dbName: dbName || "missing" }));
  process.exit(1);
}

const OPTIONS = {
  bufferCommands: false,
  serverSelectionTimeoutMS: 5_000,
  maxPoolSize: 2,
  maxIdleTimeMS: 10_000,
};

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

async function ping(label) {
  const started = Date.now();
  try {
    const r = await mongoose.connection.db.admin().command({ ping: 1 });
    return { ok: true, ms: Date.now() - started, label, okField: r?.ok, readyState: mongoose.connection.readyState };
  } catch (error) {
    return {
      ok: false,
      ms: Date.now() - started,
      label,
      readyState: mongoose.connection.readyState,
      errorName: error instanceof Error ? error.name : "Unknown",
      errorMessage: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160),
      errorCode: error?.code,
    };
  }
}

const connectStarted = Date.now();
await mongoose.connect(uri, OPTIONS);
record("baseline_initial_connect", true, {
  ms: Date.now() - connectStarted,
  readyState: mongoose.connection.readyState,
  pool: OPTIONS,
});

const warm = await ping("warm");
record("baseline_warm_ping", warm.ok, warm);

// Hold past maxIdleTimeMS so the driver may close idle sockets while mongoose
 // still reports a cached connection object (mirrors Workers global cache).
const idleMs = OPTIONS.maxIdleTimeMS + 3_000;
await new Promise((r) => setTimeout(r, idleMs));
record("baseline_after_idle_wait", true, {
  waitedMs: idleMs,
  readyState: mongoose.connection.readyState,
});

const afterIdle = await ping("after-idle");
record("baseline_ping_after_idle", afterIdle.ok, afterIdle);

// Concurrent pings with pool=2
const concurrent = await Promise.all(
  Array.from({ length: 6 }, (_, i) => ping(`concurrent-${i}`)),
);
record("baseline_concurrent_pings", concurrent.every((p) => p.ok), {
  okCount: concurrent.filter((p) => p.ok).length,
  failCount: concurrent.filter((p) => !p.ok).length,
  failures: concurrent.filter((p) => !p.ok).map((p) => ({ name: p.errorName, message: p.errorMessage, code: p.errorCode })),
  durations: concurrent.map((p) => p.ms),
});

// Simulate stale-cache reuse: keep mongoose connected handle, force close client
const client = mongoose.connection.getClient();
const forceCloseStarted = Date.now();
try {
  await client.close(true);
} catch {
  // ignore
}
record("baseline_forced_client_close", true, {
  ms: Date.now() - forceCloseStarted,
  readyState: mongoose.connection.readyState,
});

const stale = await ping("stale-after-force-close");
record("baseline_ping_on_closed_client", !stale.ok ? true : false, {
  ...stale,
  note: "expect failure without reconnect; demonstrates Connection closed class errors",
});

// Naive reconnect like a fixed connectToDatabase should do
if (mongoose.connection.readyState !== 1) {
  const reStarted = Date.now();
  try {
    await mongoose.disconnect().catch(() => undefined);
    await mongoose.connect(uri, OPTIONS);
    const recovered = await ping("recovered");
    record("baseline_manual_reconnect", recovered.ok, { ...recovered, reconnectMs: Date.now() - reStarted });
  } catch (error) {
    record("baseline_manual_reconnect", false, {
      reconnectMs: Date.now() - reStarted,
      errorName: error instanceof Error ? error.name : "Unknown",
      errorMessage: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160),
    });
  }
}

await mongoose.disconnect().catch(() => undefined);

const summary = {
  dbName,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs", "phase2e-mongo-baseline.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
