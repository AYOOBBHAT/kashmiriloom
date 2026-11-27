/**
 * Proves Mongo privilege isolation for preview.
 *
 * Usage:
 *   node scripts/verify-preview-db-isolation.mjs
 *
 * Reads MONGODB_URI from .dev.vars (preview). Optionally set:
 *   PREVIEW_RESTRICTED_MONGODB_URI — candidate restricted-user URI
 *
 * Never prints passwords. Never writes to production.
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import mongoose from "mongoose";

function load(file, overwrite = false) {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (overwrite || process.env[k] === undefined) process.env[k] = v;
  }
}

function rewriteDb(uri, dbName) {
  const scheme = uri.startsWith("mongodb+srv://") ? "mongodb+srv://" : "mongodb://";
  const rest = uri.slice(scheme.length);
  const slash = rest.indexOf("/");
  const host = slash === -1 ? rest : rest.slice(0, slash);
  const after = slash === -1 ? "" : rest.slice(slash + 1);
  const q = after.indexOf("?");
  const query = q === -1 ? "" : after.slice(q);
  return `${scheme}${host}/${dbName}${query}`;
}

function dbOf(uri) {
  const without = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const slash = without.indexOf("/");
  return slash === -1 ? "" : without.slice(slash + 1).split("?")[0];
}

function userOf(uri) {
  try {
    return new URL(uri.replace(/^mongodb\+srv/, "https")).username;
  } catch {
    return "(unparsed)";
  }
}

async function probe(label, uri, { write = false } = {}) {
  const result = {
    label,
    db: dbOf(uri),
    user: userOf(uri),
    connect: null,
    readProducts: null,
    writeDeniedOrSkipped: null,
    error: null,
  };
  let conn;
  try {
    conn = await mongoose.createConnection(uri, {
      bufferCommands: false,
      serverSelectionTimeoutMS: 12_000,
    }).asPromise();
    result.connect = "ok";
    try {
      const n = await conn.db.collection("products").countDocuments();
      result.readProducts = n;
    } catch (e) {
      result.readProducts = "denied";
      result.error = e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160);
    }
    if (write && result.db === "kashmiriloom-preview") {
      const col = conn.db.collection("_preview_isolation_probe");
      await col.insertOne({ at: new Date(), probe: true });
      await col.deleteMany({ probe: true });
      result.writeDeniedOrSkipped = "write-ok-staging-only";
    } else if (write) {
      result.writeDeniedOrSkipped = "refused-non-staging-write";
    }
  } catch (e) {
    result.connect = "failed";
    result.error = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200);
  } finally {
    await conn?.close().catch(() => {});
  }
  return result;
}

load(".env");
load(".dev.vars", true);

const current = process.env.MONGODB_URI?.trim() ?? "";
const restricted = process.env.PREVIEW_RESTRICTED_MONGODB_URI?.trim() ?? "";

if (!current) {
  console.error("MONGODB_URI missing");
  process.exit(1);
}

const out = {
  currentUserOnStaging: await probe("current→staging", rewriteDb(current, "kashmiriloom-preview"), {
    write: true,
  }),
  currentUserOnProductionRead: await probe("current→production-read", rewriteDb(current, "kashmiriloom"), {
    write: false,
  }),
};

if (restricted) {
  out.restrictedOnStaging = await probe("restricted→staging", rewriteDb(restricted, "kashmiriloom-preview"), {
    write: true,
  });
  out.restrictedOnProduction = await probe(
    "restricted→production",
    rewriteDb(restricted, "kashmiriloom"),
    { write: false },
  );
} else {
  out.restrictedUser = "not-configured (set PREVIEW_RESTRICTED_MONGODB_URI after Atlas UI create)";
}

out.dbLevelIsolation =
  restricted &&
  out.restrictedOnStaging?.connect === "ok" &&
  typeof out.restrictedOnStaging?.readProducts === "number" &&
  (out.restrictedOnProduction?.connect === "failed" ||
    out.restrictedOnProduction?.readProducts === "denied");

out.currentUserCanReadProduction =
  out.currentUserOnProductionRead?.connect === "ok" &&
  typeof out.currentUserOnProductionRead?.readProducts === "number";

console.log(JSON.stringify(out, null, 2));
