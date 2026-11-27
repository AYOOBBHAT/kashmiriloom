/**
 * Clone catalogue data into an isolated preview MongoDB database.
 *
 * READ-ONLY against the source database named in MONGODB_URI.
 * WRITE-ONLY to MONGODB_STAGING_DB (default: kashmiriloom-preview).
 * Never writes to the source database. Never copies customers, orders,
 * sessions, password resets, or webhook events.
 *
 * Usage (from repo or cf-preview tree):
 *   node --env-file=.env scripts/prepare-preview-staging-db.mjs
 * Optional:
 *   MONGODB_STAGING_DB=kashmiriloom-preview
 *   PREVIEW_ADMIN_EMAIL / PREVIEW_ADMIN_PASSWORD — bootstrap staging admin only
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import mongoose from "mongoose";
import { hash } from "bcryptjs";

const STAGING_DB = (process.env.MONGODB_STAGING_DB ?? "kashmiriloom-preview").trim();
const FORBIDDEN_SOURCE_WRITES = true;
const CATALOGUE_COLLECTIONS = ["products", "categories"];
const SKIP_COLLECTIONS = new Set([
  "customers",
  "orders",
  "customersessions",
  "passwordresets",
  "webhookevents",
  "ordernotifications",
  "admins",
]);

function parseEnvFile(name) {
  const path = resolve(process.cwd(), name);
  if (!existsSync(path)) return new Map();
  const entries = new Map();
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const body = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const i = body.indexOf("=");
    if (i === -1) continue;
    const key = body.slice(0, i).trim();
    let value = body.slice(i + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && process.env[key] === undefined) {
      process.env[key] = value;
      entries.set(key, value);
    }
  }
  return entries;
}

function rewriteDbName(uri, dbName) {
  const scheme = uri.startsWith("mongodb+srv://")
    ? "mongodb+srv://"
    : uri.startsWith("mongodb://")
      ? "mongodb://"
      : null;
  if (!scheme) throw new Error("MONGODB_URI must start with mongodb:// or mongodb+srv://");
  const rest = uri.slice(scheme.length);
  const slash = rest.indexOf("/");
  const hostAndAuth = slash === -1 ? rest : rest.slice(0, slash);
  const afterSlash = slash === -1 ? "" : rest.slice(slash + 1);
  const q = afterSlash.indexOf("?");
  const query = q === -1 ? "" : afterSlash.slice(q);
  return `${scheme}${hostAndAuth}/${dbName}${query}`;
}

function sourceDbName(uri) {
  const without = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const slash = without.indexOf("/");
  if (slash === -1) return "";
  return without.slice(slash + 1).split("?")[0] ?? "";
}

function redactUri(uri) {
  return uri.replace(/\/\/([^/@]+)@/, "//***@");
}

async function copyCollection(sourceDb, targetDb, name) {
  const source = sourceDb.collection(name);
  const target = targetDb.collection(name);
  const count = await source.countDocuments();
  await target.deleteMany({});
  if (count === 0) {
    console.log(`  ${name}: 0 documents`);
    return 0;
  }
  const docs = await source.find({}).toArray();
  if (docs.length) {
    await target.insertMany(docs, { ordered: false });
  }
  console.log(`  ${name}: copied ${docs.length}`);
  return docs.length;
}

async function ensurePreviewAdmin(targetDb) {
  // Never reuse production ADMIN_EMAIL. Preview gets its own identity unless
  // PREVIEW_ADMIN_EMAIL is set explicitly for this staging database.
  const email = (
    process.env.PREVIEW_ADMIN_EMAIL?.trim() ||
    "preview-admin@kashmiriloom.workers.dev"
  ).toLowerCase();
  let password = process.env.PREVIEW_ADMIN_PASSWORD ?? "";
  let generated = false;
  if (password.length < 10) {
    password = `Pv!${randomBytes(18).toString("base64url")}`;
    generated = true;
  }
  const passwordHash = await hash(password, 12);
  const admins = targetDb.collection("admins");
  await admins.deleteMany({});
  await admins.insertOne({
    email,
    passwordHash,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const fingerprint = createHash("sha256").update(email).digest("hex").slice(0, 12);
  console.log(
    `  admins: preview admin ready emailFingerprint=${fingerprint} passwordGenerated=${generated}`,
  );
  return { email, password, generated };
}

function writePreviewEnvNote(stagingUri, admin) {
  const out = resolve(process.cwd(), ".dev.vars.preview-staging.note");
  const lines = [
    "# Generated locally. Not for git. Contains staging pointers only.",
    `# stagingUriRedacted=${redactUri(stagingUri)}`,
    `# stagingDb=${STAGING_DB}`,
    `# previewAdminEmail=${admin.email}`,
    admin.generated
      ? `# previewAdminPassword was generated — see console one-time print`
      : `# previewAdminPassword taken from PREVIEW_ADMIN_PASSWORD / ADMIN_PASSWORD`,
  ];
  writeFileSync(out, lines.join("\n") + "\n");
  console.log(`Wrote ${out}`);
}

async function main() {
  parseEnvFile(".env");
  parseEnvFile(".env.local");
  parseEnvFile(".dev.vars");

  const sourceUri = process.env.MONGODB_URI?.trim() ?? "";
  if (!sourceUri) {
    console.error("MONGODB_URI is missing. Value not printed.");
    process.exitCode = 1;
    return;
  }

  const sourceName = sourceDbName(sourceUri) || "kashmiriloom";
  if (sourceName === STAGING_DB) {
    console.error(
      `Refusing to run: source database "${sourceName}" equals staging database. Set MONGODB_STAGING_DB to a different name.`,
    );
    process.exitCode = 1;
    return;
  }
  if (STAGING_DB === "kashmiriloom") {
    console.error('Refusing to use staging database name "kashmiriloom".');
    process.exitCode = 1;
    return;
  }

  const stagingUri = rewriteDbName(sourceUri, STAGING_DB);
  console.log(`Source db: ${sourceName} (read-only)`);
  console.log(`Staging db: ${STAGING_DB} (write target)`);
  console.log(`Source URI host redacted: ${redactUri(sourceUri)}`);
  void FORBIDDEN_SOURCE_WRITES;

  const sourceConn = await mongoose.createConnection(sourceUri, {
    bufferCommands: false,
    serverSelectionTimeoutMS: 12_000,
  }).asPromise();
  const stagingConn = await mongoose.createConnection(stagingUri, {
    bufferCommands: false,
    serverSelectionTimeoutMS: 12_000,
  }).asPromise();

  try {
    if (sourceConn.name === stagingConn.name) {
      throw new Error("Source and staging resolved to the same database name.");
    }
    console.log("Copying catalogue collections…");
    let total = 0;
    for (const name of CATALOGUE_COLLECTIONS) {
      total += await copyCollection(sourceConn.db, stagingConn.db, name);
    }
    for (const name of SKIP_COLLECTIONS) {
      const exists = (await sourceConn.db.listCollections({ name }).toArray()).length > 0;
      if (exists) {
        console.log(`  skip ${name} (not copied)`);
      }
    }
    const admin = await ensurePreviewAdmin(stagingConn.db);
    writePreviewEnvNote(stagingUri, admin);
    console.log(`Done. Copied ${total} catalogue documents into ${STAGING_DB}.`);
    if (admin.generated) {
      console.log("ONE-TIME preview admin password (store in a password manager, not git):");
      console.log(admin.password);
    }
    console.log(`Preview admin email: ${admin.email}`);
  } finally {
    await Promise.allSettled([sourceConn.close(), stagingConn.close()]);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
