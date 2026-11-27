/**
 * Phase 2F — Resend inbox delivery to project-owned mailbox (EMAIL_FROM / support@domain).
 * Final evidence omits recipient local-part and raw reset token.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const previewRoot = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";

function load(file, overwrite = false) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (overwrite || process.env[k] === undefined) process.env[k] = v;
  }
}
load(path.join(previewRoot, ".dev.vars"));
load(path.join(previewRoot, ".dev.vars.preview-db-user.tmp"), true);
process.env.PREVIEW_STAGING_GUARD = "1";

const from = process.env.EMAIL_FROM || "";
const m = /<([^>]+)>/.exec(from);
const recipient = (m ? m[1] : from).trim().toLowerCase();
if (!recipient.includes("@") || /example\.com$|workers\.dev$/i.test(recipient)) {
  throw new Error("No project-owned mailbox configured in EMAIL_FROM");
}
const recipientHash = createHash("sha256").update(recipient).digest("hex").slice(0, 12);
const recipientDomain = recipient.split("@")[1];

const mongoPkg = readdirSync(path.join(previewRoot, "node_modules", ".pnpm")).find((n) => n.startsWith("mongodb@"));
const requireMongo = createRequire(
  path.join(previewRoot, "node_modules", ".pnpm", mongoPkg, "node_modules", "mongodb", "package.json"),
);
const { MongoClient } = requireMongo("mongodb");

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
const uri = process.env.MONGODB_URI || "";
const dbName = dbNameFromUri(uri);
if (dbName !== "kashmiriloom-preview") throw new Error("refusing non-staging db");

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { registerCustomer, requestPasswordReset, consumePasswordReset } = await import("@/lib/customers/accounts");

await connectToDatabase();
const password = `Aa1!${randomBytes(9).toString("hex")}`;
const reg = await registerCustomer(
  { name: "Phase2F Owner Mail", email: recipient, password },
  { ip: "phase2f-email" },
);
record("customer_ready", Boolean(reg.ok || /already|exists|registered/i.test(String(reg.message || ""))), {
  regOk: Boolean(reg.ok),
});

let captured = null;
const local = await requestPasswordReset(recipient, {
  ip: "phase2f-email",
  appUrl: base,
  mailer: {
    async sendPasswordReset(message) {
      captured = {
        hasToken: /token=/.test(message.resetUrl),
        host: new URL(message.resetUrl).host,
        resetUrl: message.resetUrl,
        to: message.to,
      };
    },
  },
});
record("reset_body_preview_link", Boolean(captured?.hasToken && captured.host.includes("kashmiriloom-preview")), {
  host: captured?.host || null,
  tokenPresent: Boolean(captured?.hasToken),
  publicMessageOk: /on its way|account exists/i.test(local.message || ""),
});

let resendAccepted = false;
let resendId = null;
let resendError = null;
if (captured) {
  try {
    const { Resend } = await import("resend");
    const resend = new Resend(process.env.RESEND_API_KEY);
    const sent = await resend.emails.send({
      from,
      to: captured.to,
      subject: "Reset your KashmiriLoom password",
      text: [
        "A password reset was requested for your KashmiriLoom account.",
        "",
        "Open this link to choose a new password. It expires in 30 minutes and works once:",
        captured.resetUrl,
        "",
        "If you did not ask for this, you can ignore the message.",
      ].join("\n"),
    });
    if (sent?.error) resendError = String(sent.error.message || JSON.stringify(sent.error)).slice(0, 160);
    else {
      resendAccepted = true;
      resendId = sent?.data?.id || sent?.id || null;
    }
  } catch (e) {
    resendError = e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160);
  }
}
record("resend_api_accept", resendAccepted, {
  idPresent: Boolean(resendId),
  error: resendError,
  recipientDomain,
  recipientHash,
});

let deliveryStatus = null;
if (resendId) {
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    const detail = await fetch(`https://api.resend.com/emails/${resendId}`, {
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    });
    const doc = await detail.json().catch(() => ({}));
    deliveryStatus = doc.last_event || doc.status || null;
    if (deliveryStatus && /delivered|opened|clicked|sent/i.test(String(deliveryStatus))) break;
  }
}
record("resend_delivery_status", Boolean(deliveryStatus && /delivered|opened|clicked|sent/i.test(String(deliveryStatus))), {
  status: deliveryStatus,
});

const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8000 });
await client.connect();
const db = client.db(dbName);
const customer = await db.collection("customers").findOne({ email: recipient });
const reset = await db
  .collection("passwordresets")
  .find({ customerId: customer?._id, usedAt: { $exists: false } })
  .sort({ createdAt: -1 })
  .limit(1)
  .next();
const expiresInMin = reset?.expiresAt ? (new Date(reset.expiresAt).getTime() - Date.now()) / 60000 : null;
record("token_expiry_window", Boolean(reset && expiresInMin > 25 && expiresInMin < 35), {
  expiresInMin: expiresInMin != null ? Math.round(expiresInMin * 100) / 100 : null,
});

let consume1 = null;
let consume2 = null;
if (captured?.resetUrl) {
  const token = new URL(captured.resetUrl).searchParams.get("token");
  const newPass = `Bb2!${randomBytes(9).toString("hex")}`;
  consume1 = await consumePasswordReset(token, newPass, { ip: "phase2f-email" });
  consume2 = await consumePasswordReset(token, newPass, { ip: "phase2f-email" });
}
record("single_use", Boolean(consume1?.ok) && !consume2?.ok, {
  firstOk: Boolean(consume1?.ok),
  secondOk: Boolean(consume2?.ok),
  secondMessage: consume2?.ok ? null : String(consume2?.message || "").slice(0, 80),
});

await client.close();
await disconnectDatabase();

const out = {
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  recipientHash,
  recipientDomain,
  previewHost: "kashmiriloom-preview.kashmiriloom.workers.dev",
  results,
};
writeFileSync(path.join(root, "docs/phase2f-resend-inbox.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed, recipientDomain, deliveryStatus, resendAccepted }));
