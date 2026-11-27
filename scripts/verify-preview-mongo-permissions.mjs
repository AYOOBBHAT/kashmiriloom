/**
 * Prove MongoDB permission isolation for the preview Worker URI.
 *
 * Reads MONGODB_URI from .dev.vars (overwrite) or process env.
 * Optional: PREVIEW_MONGODB_URI_RESTRICTED for a candidate restricted user.
 *
 * Never writes to kashmiriloom (production). Staging writes are limited to a
 * harmless find/count unless --write-ping is passed (staging only).
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import mongoose from "mongoose";

function loadEnv(file, { overwrite = false } = {}) {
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
    return new URL(uri.replace(/^mongodb\+srv/, "https").replace(/^mongodb/, "http")).username;
  } catch {
    return "";
  }
}

async function probe(label, uri, collection) {
  const started = Date.now();
  let conn;
  try {
    conn = await mongoose.createConnection(uri, {
      bufferCommands: false,
      serverSelectionTimeoutMS: 12_000,
    }).asPromise();
    const count = await conn.db.collection(collection).countDocuments();
    return {
      label,
      db: dbOf(uri),
      user: userOf(uri),
      ok: true,
      count,
      ms: Date.now() - started,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    const codeName =
      error && typeof error === "object" && "codeName" in error ? error.codeName : undefined;
    return {
      label,
      db: dbOf(uri),
      user: userOf(uri),
      ok: false,
      ms: Date.now() - started,
      code,
      codeName,
      // Redact URI fragments if drivers echo them.
      error: message.replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, "mongodb://[redacted]").slice(0, 240),
    };
  } finally {
    await conn?.close().catch(() => undefined);
  }
}

loadEnv(".env");
loadEnv(".dev.vars", { overwrite: true });

const primary = (process.env.PREVIEW_MONGODB_URI_RESTRICTED || process.env.MONGODB_URI || "").trim();
if (!primary) {
  console.error("No MONGODB_URI / PREVIEW_MONGODB_URI_RESTRICTED available.");
  process.exit(1);
}

const stagingUri = rewriteDb(primary, "kashmiriloom-preview");
const productionUri = rewriteDb(primary, "kashmiriloom");

const staging = await probe("staging-read", stagingUri, "products");
const production = await probe("production-read-must-fail-for-restricted-user", productionUri, "products");

const hardIsolated = staging.ok === true && production.ok === false;
const sharedUserRisk = staging.ok === true && production.ok === true;

console.log(
  JSON.stringify(
    {
      uriDatabasePath: dbOf(primary),
      user: userOf(primary),
      usingRestrictedEnvVar: Boolean(process.env.PREVIEW_MONGODB_URI_RESTRICTED),
      staging,
      production,
      hardIsolated,
      sharedUserRisk,
      stagingGuardExpected: process.env.PREVIEW_STAGING_GUARD === "1",
      interpretation: hardIsolated
        ? "Database permissions deny production access for this user."
        : sharedUserRisk
          ? "This user can still read production. Create a readWrite-only user on kashmiriloom-preview (see docs/preview-atlas-db-user.md)."
          : "Staging read failed; fix preview credentials before deploying.",
    },
    null,
    2,
  ),
);

process.exitCode = hardIsolated ? 0 : 2;
