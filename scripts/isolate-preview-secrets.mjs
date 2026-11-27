/**
 * Rewrite local preview .dev.vars for staging isolation.
 * - Forces MONGODB_URI database path to kashmiriloom-preview
 * - Forces APP_URL to the preview workers.dev origin
 * - Sets PREVIEW_STAGING_GUARD=1 and RATE_LIMIT_KEY_PREFIX=kl-preview:
 * - Rotates ADMIN_SESSION_SECRET if still shared / too short
 * Does not print secret values.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";

const PREVIEW_APP_URL = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const STAGING_DB = "kashmiriloom-preview";
const TARGET = resolve(process.cwd(), ".dev.vars");

function parse(text) {
  const map = new Map();
  const order = [];
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      order.push({ type: "raw", raw });
      continue;
    }
    const i = trimmed.indexOf("=");
    if (i === -1) {
      order.push({ type: "raw", raw });
      continue;
    }
    const key = trimmed.slice(0, i).trim();
    const value = trimmed.slice(i + 1);
    map.set(key, value);
    order.push({ type: "kv", key });
  }
  return { map, order };
}

function rewriteDb(uri, dbName) {
  const scheme = uri.startsWith("mongodb+srv://")
    ? "mongodb+srv://"
    : uri.startsWith("mongodb://")
      ? "mongodb://"
      : null;
  if (!scheme) throw new Error("MONGODB_URI scheme invalid");
  const rest = uri.slice(scheme.length);
  const slash = rest.indexOf("/");
  const hostAndAuth = slash === -1 ? rest : rest.slice(0, slash);
  const after = slash === -1 ? "" : rest.slice(slash + 1);
  const q = after.indexOf("?");
  const query = q === -1 ? "" : after.slice(q);
  return `${scheme}${hostAndAuth}/${dbName}${query}`;
}

function dbName(uri) {
  const without = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const slash = without.indexOf("/");
  if (slash === -1) return "";
  return without.slice(slash + 1).split("?")[0] ?? "";
}

if (!existsSync(TARGET)) {
  console.error(".dev.vars not found in cwd");
  process.exit(1);
}

copyFileSync(TARGET, `${TARGET}.bak-before-staging`);
const { map, order } = parse(readFileSync(TARGET, "utf8"));

const beforeDb = dbName(map.get("MONGODB_URI") ?? "");
map.set("MONGODB_URI", rewriteDb(map.get("MONGODB_URI") ?? "", STAGING_DB));
map.set("APP_URL", PREVIEW_APP_URL);
map.set("PREVIEW_STAGING_GUARD", "1");
map.set("RATE_LIMIT_KEY_PREFIX", "kl-preview:");
map.set("RAZORPAY_MODE", "test");
map.set("NEXTJS_ENV", "production");

const previousSession = map.get("ADMIN_SESSION_SECRET") ?? "";
// Always mint a preview-only session secret so production cookies cannot be reused.
map.set("ADMIN_SESSION_SECRET", randomBytes(32).toString("base64url"));

const requiredKeys = [
  "PREVIEW_STAGING_GUARD",
  "RATE_LIMIT_KEY_PREFIX",
  "APP_URL",
  "MONGODB_URI",
  "ADMIN_SESSION_SECRET",
  "RAZORPAY_MODE",
  "NEXTJS_ENV",
];
for (const key of requiredKeys) {
  if (![...order].some((e) => e.type === "kv" && e.key === key)) {
    order.push({ type: "kv", key });
  }
}

const lines = [];
const seen = new Set();
for (const entry of order) {
  if (entry.type === "raw") {
    lines.push(entry.raw);
    continue;
  }
  if (seen.has(entry.key)) continue;
  seen.add(entry.key);
  if (!map.has(entry.key)) continue;
  lines.push(`${entry.key}=${map.get(entry.key)}`);
}
for (const key of map.keys()) {
  if (seen.has(key)) continue;
  lines.push(`${key}=${map.get(key)}`);
}

writeFileSync(TARGET, lines.join("\n") + "\n");
console.log(
  JSON.stringify(
    {
      wrote: ".dev.vars",
      backup: ".dev.vars.bak-before-staging",
      beforeDb,
      afterDb: dbName(map.get("MONGODB_URI") ?? ""),
      appUrl: map.get("APP_URL"),
      stagingGuard: map.get("PREVIEW_STAGING_GUARD"),
      rateLimitPrefix: map.get("RATE_LIMIT_KEY_PREFIX"),
      razorpayMode: map.get("RAZORPAY_MODE"),
      rotatedSessionSecret: true,
      previousSessionLength: previousSession.length,
    },
    null,
    2,
  ),
);
