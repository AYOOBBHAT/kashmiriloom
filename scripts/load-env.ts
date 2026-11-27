import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const PRODUCTION_DB_NAME = "kashmiriloom";

function parseEnv(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const body = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const separator = body.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const key = body.slice(0, separator).trim();
    let value = body.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      entries.set(key, value);
    }
  }
  return entries;
}

function readEnvFile(name: string): Map<string, string> | null {
  const path = resolve(process.cwd(), name);
  if (!existsSync(path)) {
    return null;
  }
  return parseEnv(readFileSync(path, "utf8"));
}

function applyEnvFile(entries: Map<string, string>, overwrite: boolean): void {
  for (const [key, value] of entries) {
    if (overwrite || process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function databaseNameFromUri(uri: string): string | null {
  const withoutProtocol = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const slash = withoutProtocol.indexOf("/");
  if (slash === -1) {
    return null;
  }
  const path = withoutProtocol.slice(slash + 1).split("?")[0] ?? "";
  return path.length > 0 ? path : null;
}

export type SeedEnvSource = ".env.test.local" | ".env.local" | ".env" | "process" | "missing";

/**
 * Match Next.js precedence for seed/test scripts:
 * process (already set) < .env < .env.local < .env.test.local
 * `.env.test.local` is gitignored by `.env*` and is for an isolated catalogue database only.
 */
export function loadSeedEnv(): SeedEnvSource {
  const alreadySet = process.env.MONGODB_URI?.trim();
  const shared = readEnvFile(".env");
  const local = readEnvFile(".env.local");
  const testLocal = readEnvFile(".env.test.local");

  if (shared) {
    applyEnvFile(shared, false);
  }
  if (local) {
    applyEnvFile(local, true);
  }
  if (testLocal) {
    applyEnvFile(testLocal, true);
  }

  if (testLocal?.has("MONGODB_URI") && testLocal.get("MONGODB_URI")?.trim()) {
    return ".env.test.local";
  }
  if (local?.has("MONGODB_URI") && local.get("MONGODB_URI")?.trim()) {
    return ".env.local";
  }
  if (alreadySet) {
    return "process";
  }
  if (shared?.has("MONGODB_URI") && process.env.MONGODB_URI?.trim()) {
    return ".env";
  }
  return "missing";
}

/**
 * Refuse the production catalogue database for local Node tests.
 * Point MONGODB_URI (or `.env.test.local`) at `kashmiriloom-preview` / `kashmiriloom-test`
 * and keep PREVIEW_STAGING_GUARD=1. Does not print the URI.
 */
export function requireIsolatedTestMongo(): void {
  if (process.env.PREVIEW_STAGING_GUARD?.trim() !== "1") {
    process.env.PREVIEW_STAGING_GUARD = "1";
  }
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error(
      "Mongo-backed tests need MONGODB_URI for an isolated database. Create gitignored .env.test.local with a URI whose path is kashmiriloom-preview or kashmiriloom-test (never kashmiriloom).",
    );
  }
  if (!uri.startsWith("mongodb://") && !uri.startsWith("mongodb+srv://")) {
    throw new Error("MONGODB_URI must be a mongodb:// or mongodb+srv:// connection string.");
  }
  const dbName = databaseNameFromUri(uri) ?? PRODUCTION_DB_NAME;
  if (dbName === PRODUCTION_DB_NAME) {
    throw new Error(
      "Mongo-backed tests refuse the production database name kashmiriloom. Use an isolated database path such as kashmiriloom-preview or kashmiriloom-test.",
    );
  }
}
