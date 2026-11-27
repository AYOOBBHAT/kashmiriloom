/**
 * Copy non-placeholder Razorpay TEST credentials from .dev.vars.example into
 * preview .dev.vars / .env without printing secret values. Then verify API auth shape.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const desktop = "C:\\Users\\AYOOB\\OneDrive\\Desktop\\kashmiriloom";
const preview = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const examplePath = path.join(desktop, ".dev.vars.example");

function parseEnv(text) {
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[t.slice(0, i).trim()] = v;
  }
  return env;
}

function upsert(file, updates) {
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  const lines = existing.split(/\r?\n/);
  const seen = new Set();
  const out = lines.map((line) => {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) return line;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    if (k in updates) {
      seen.add(k);
      return `${k}=${updates[k]}`;
    }
    return line;
  });
  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) out.push(`${k}=${v}`);
  }
  writeFileSync(file, out.join("\n").replace(/\n*$/, "\n"));
}

const example = parseEnv(readFileSync(examplePath, "utf8"));
const keyId = (example.RAZORPAY_KEY_ID || "").trim();
const keySecret = (example.RAZORPAY_KEY_SECRET || "").trim();
const mode = (example.RAZORPAY_MODE || "test").trim();

const placeholder =
  /replace/i.test(keyId) ||
  /replace-with|changeme|your-/i.test(keySecret) ||
  !keyId.startsWith("rzp_test_") ||
  keySecret.length < 8;

if (placeholder) {
  console.log(JSON.stringify({ ok: false, error: "example still has placeholder Razorpay credentials" }));
  process.exit(1);
}
if (keyId.startsWith("rzp_live_") || keySecret.startsWith("rzp_live_")) {
  console.log(JSON.stringify({ ok: false, error: "refusing live Razorpay credentials" }));
  process.exit(1);
}

const updates = {
  RAZORPAY_MODE: mode || "test",
  RAZORPAY_KEY_ID: keyId,
  RAZORPAY_KEY_SECRET: keySecret,
};

upsert(path.join(preview, ".dev.vars"), updates);
upsert(path.join(preview, ".env"), updates);

// Probe Orders API — status only, never log bodies with secrets
const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
const res = await fetch("https://api.razorpay.com/v1/orders", {
  method: "POST",
  headers: {
    Authorization: `Basic ${auth}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    amount: 10000,
    currency: "INR",
    receipt: `kl-cred-probe-${Date.now().toString(36)}`.slice(0, 40),
  }),
  signal: AbortSignal.timeout(15_000),
});
const body = await res.json().catch(() => ({}));
const orderId = typeof body.id === "string" ? body.id : null;
console.log(
  JSON.stringify({
    ok: res.status === 200 && Boolean(orderId?.startsWith("order_")),
    httpStatus: res.status,
    mode,
    keyIdLen: keyId.length,
    keyIdPrefix: keyId.slice(0, 8),
    secretLen: keySecret.length,
    secretPlaceholder: false,
    orderIdPrefix: orderId ? orderId.slice(0, 10) : null,
    errorCode: body.error?.code || null,
    errorDescription: body.error?.description || null,
    syncedFiles: [".dev.vars", ".env"],
  }),
);

// Restore example to placeholders so secrets are not left in a commonly committed template.
const exampleText = readFileSync(examplePath, "utf8")
  .replace(/^RAZORPAY_KEY_ID=.*$/m, "RAZORPAY_KEY_ID=rzp_test_replace_me")
  .replace(/^RAZORPAY_KEY_SECRET=.*$/m, "RAZORPAY_KEY_SECRET=replace-with-the-test-key-secret");
writeFileSync(examplePath, exampleText);

process.exit(res.status === 200 && orderId ? 0 : 1);
