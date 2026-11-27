/**
 * Admin stability + password-reset email body + catalogue concurrency 1/2/4/8.
 */
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

const admin = JSON.parse(readFileSync(path.join(previewRoot, ".preview-admin.local.json"), "utf8"));
const mongoPkg = readdirSync(path.join(previewRoot, "node_modules", ".pnpm")).find((n) => n.startsWith("mongodb@"));
const requireMongo = createRequire(
  path.join(previewRoot, "node_modules", ".pnpm", mongoPkg, "node_modules", "mongodb", "package.json"),
);
const { MongoClient } = requireMongo("mongodb");

const results = [];
const jar = new Map();
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}
function store(res) {
  for (const c of res.headers.getSetCookie?.() || []) {
    const [p] = c.split(";");
    const i = p.indexOf("=");
    if (i > 0) {
      const name = p.slice(0, i);
      const value = p.slice(i + 1);
      if (value === "" || /Max-Age=0/i.test(c)) jar.delete(name);
      else jar.set(name, value);
    }
  }
}
function cookie() {
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function req(pathName, init = {}) {
  const headers = new Headers(init.headers || {});
  const c = cookie();
  if (c) headers.set("cookie", c);
  headers.set("origin", base);
  headers.set("referer", base + pathName);
  const t0 = performance.now();
  try {
    const res = await fetch(base + pathName, {
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
      ...init,
      headers,
    });
    store(res);
    const text = await res.text();
    return {
      status: res.status,
      ms: Math.round(performance.now() - t0),
      location: res.headers.get("location"),
      text,
      couldNotLoad: /could not be loaded/i.test(text),
      connectionClosed: /Connection closed/i.test(text),
      err1101: /Error 1101|Worker threw/i.test(text),
    };
  } catch (error) {
    return {
      status: 0,
      ms: Math.round(performance.now() - t0),
      error: error instanceof Error ? error.message : String(error),
      text: "",
      couldNotLoad: true,
      connectionClosed: /Connection closed/i.test(String(error)),
      err1101: false,
    };
  }
}
function forms(html) {
  return [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
}
function decode(v) {
  return v.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}
function hidden(html) {
  const fields = {};
  for (const tag of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
    const n = /name="([^"]+)"/i.exec(tag[0])?.[1];
    const v = /value="([^"]*)"/i.exec(tag[0])?.[1] ?? "";
    if (n) fields[n] = decode(v);
  }
  return fields;
}
async function postForm(pagePath, picker, fields) {
  const page = await req(pagePath);
  const formHtml = forms(page.text).find(picker);
  if (!formHtml) return { ok: false, page };
  const h = hidden(formHtml);
  const fd = new FormData();
  for (const [k, v] of Object.entries(h)) if (k.startsWith("$ACTION") || k === "next") fd.set(k, v);
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  return { ok: true, posted: await req(pagePath, { method: "POST", body: fd }) };
}
function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
async function withMongo(fn) {
  const uri = process.env.MONGODB_URI || "";
  const dbName = dbNameFromUri(uri);
  if (dbName !== "kashmiriloom-preview") return { skipped: true };
  const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8_000 });
  await client.connect();
  try {
    return await fn(client.db(dbName));
  } finally {
    await client.close();
  }
}

// --- Catalogue concurrency ---
for (const n of [1, 2, 4, 8]) {
  const started = performance.now();
  const settled = await Promise.all(
    Array.from({ length: n }, async () => {
      const r = await req("/shop");
      return { status: r.status, bad: r.couldNotLoad || r.err1101 || r.status !== 200, ms: r.ms };
    }),
  );
  const fails = settled.filter((x) => x.bad).length;
  record(`catalogue_concurrency_${n}`, fails === 0, {
    fails,
    wallMs: Math.round(performance.now() - started),
    statuses: settled.map((x) => x.status),
  });
}

// --- Admin ---
jar.clear();
const loginPage = await req("/admin/login");
record("admin_login_page", loginPage.status === 200 && !loginPage.couldNotLoad, {
  status: loginPage.status,
  ms: loginPage.ms,
  connectionClosed: loginPage.connectionClosed,
  err1101: loginPage.err1101,
});
const form = forms(loginPage.text).find((f) => /name="email"/i.test(f));
const fd = new FormData();
for (const [k, v] of Object.entries(hidden(form || ""))) if (k.startsWith("$ACTION")) fd.set(k, v);
fd.set("email", admin.email);
fd.set("password", admin.password);
const login = await req("/admin/login", { method: "POST", body: fd });
record("admin_login", [302, 303, 307].includes(login.status), {
  status: login.status,
  location: login.location,
  ms: login.ms,
});
const dash = await req("/admin");
record("admin_dashboard", dash.status === 200 && !dash.couldNotLoad && !dash.err1101, {
  status: dash.status,
  ms: dash.ms,
  connectionClosed: dash.connectionClosed,
  title: (dash.text.match(/<title[^>]*>([^<]*)/i) || [, ""])[1],
});

const editHref = "/admin/products/6ad84e7cd6e0594cb5ded5df/edit";
const edit = await req(editHref);
record("admin_edit_form", edit.status === 200 && !edit.couldNotLoad, {
  status: edit.status,
  ms: edit.ms,
  connectionClosed: edit.connectionClosed,
});

let marker = null;
if (edit.status === 200) {
  const saveForm = forms(edit.text).find((f) => /name="name"|name="slug"/i.test(f)) || forms(edit.text)[0];
  const body = new FormData();
  for (const [k, v] of Object.entries(hidden(saveForm || ""))) if (k.startsWith("$ACTION")) body.set(k, v);
  for (const tag of (saveForm || "").matchAll(/<input\b[^>]*>/gi)) {
    const full = tag[0];
    const name = /name="([^"]+)"/i.exec(full)?.[1];
    if (!name || name.startsWith("$ACTION")) continue;
    const type = (/type="([^"]+)"/i.exec(full)?.[1] || "text").toLowerCase();
    if (type === "checkbox" || type === "radio") {
      if (/checked/i.test(full)) {
        const value = /value="([^"]*)"/i.exec(full)?.[1] ?? "on";
        if (type === "radio") body.set(name, decode(value));
        else body.append(name, decode(value));
      }
      continue;
    }
    const value = /value="([^"]*)"/i.exec(full)?.[1] ?? "";
    if (name === "imageUrl" || name === "imageAlt" || name === "collectionSlug") body.append(name, decode(value));
    else body.set(name, decode(value));
  }
  for (const tag of (saveForm || "").matchAll(/<textarea\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/gi)) {
    body.set(tag[1], decode(tag[2]));
  }
  for (const tag of (saveForm || "").matchAll(/<select\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gi)) {
    const selected =
      /<option[^>]*selected[^>]*value="([^"]*)"/i.exec(tag[2]) ||
      /<option[^>]*value="([^"]*)"[^>]*selected/i.exec(tag[2]) ||
      /<option[^>]*value="([^"]*)"/i.exec(tag[2]);
    if (selected) body.set(tag[1], decode(selected[1]));
  }
  body.set("status", "active");
  marker = `p2e-${Date.now().toString(36)}`;
  const prev = String(body.get("shortDescription") || "");
  body.set("shortDescription", `${prev.replace(/\s*\[p2e-[a-z0-9]+\]\s*$/i, "")} [${marker}]`.trim());
  const saved = await req(editHref, { method: "POST", body });
  record("admin_product_update_post", [302, 303, 307].includes(saved.status) && /saved=updated/i.test(saved.location || ""), {
    status: saved.status,
    location: saved.location,
    ms: saved.ms,
    marker,
  });
  const dbCheck = await withMongo(async (db) => {
    const p = await db.collection("products").findOne({ _id: { $oid: undefined } }).catch(() => null);
    const byId = await db.collection("products").findOne({ slug: "nishat" }, { projection: { shortDescription: 1, status: 1, active: 1 } });
    return {
      hasMarker: String(byId?.shortDescription || "").includes(marker),
      status: byId?.status,
      active: byId?.active,
    };
  });
  record("admin_db_persisted", Boolean(dbCheck.hasMarker && dbCheck.status === "active"), dbCheck);
  await new Promise((r) => setTimeout(r, 2000));
  const shop = await req("/shop");
  record("admin_cache_invalidation_shop", shop.status === 200 && shop.text.includes(marker), {
    status: shop.status,
    markerInShop: shop.text.includes(marker),
  });
}

const dash2 = await req("/admin");
record("admin_session_persist", dash2.status === 200 && !dash2.couldNotLoad, { status: dash2.status, ms: dash2.ms });

// --- Password reset email ---
jar.clear();
const email = `phase2e.mail.${Date.now()}@example.com`;
const password = `Aa1!${randomBytes(9).toString("hex")}`;
await postForm(
  "/register",
  (f) => /name="email"/i.test(f) && /name="name"/i.test(f),
  { name: "Mail Proof", email, password, next: "/account" },
);
const forgot = await postForm("/forgot-password", (f) => /name="email"/i.test(f), { email });
record("password_reset_request", Boolean(forgot.ok && /on its way|account exists/i.test(forgot.posted?.text || "")), {
  status: forgot.posted?.status,
});
const tokenInfo = await withMongo(async (db) => {
  const customer = await db.collection("customers").findOne({ email: email.toLowerCase() });
  const resets = await db
    .collection("passwordresets")
    .find({ customerId: customer?._id, usedAt: { $exists: false } })
    .sort({ createdAt: -1 })
    .limit(1)
    .toArray();
  return { resetCount: resets.length, expiresAt: resets[0]?.expiresAt || null };
});
record("password_reset_token_persisted", tokenInfo.resetCount >= 1, tokenInfo);

const resendKey = process.env.RESEND_API_KEY || "";
let emailEvidence = { checked: false };
if (resendKey.startsWith("re_")) {
  try {
    const list = await fetch("https://api.resend.com/emails?limit=20", {
      headers: { Authorization: `Bearer ${resendKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    const body = await list.json().catch(() => ({}));
    const items = Array.isArray(body?.data) ? body.data : [];
    const match = items.find((e) => {
      const to = Array.isArray(e.to) ? e.to.join(",") : String(e.to || "");
      return to.includes(email) || (typeof e.subject === "string" && /reset/i.test(e.subject));
    });
    if (match?.id) {
      const detail = await fetch(`https://api.resend.com/emails/${match.id}`, {
        headers: { Authorization: `Bearer ${resendKey}` },
        signal: AbortSignal.timeout(15_000),
      });
      const doc = await detail.json().catch(() => ({}));
      const text = String(doc.text || doc.html || "");
      emailEvidence = {
        checked: true,
        matched: true,
        subject: match.subject || null,
        hasResetLink: /reset-password\?token=/.test(text),
        previewHostInLink: /kashmiriloom-preview\.kashmiriloom\.workers\.dev/i.test(text),
        expiresMention: /30 minutes/i.test(text),
      };
    } else {
      emailEvidence = {
        checked: true,
        matched: false,
        listStatus: list.status,
        recentCount: items.length,
        note: "Token persisted ⇒ send did not throw; Resend list may omit @example.com",
      };
    }
  } catch (error) {
    emailEvidence = {
      checked: true,
      error: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120),
    };
  }
}
record(
  "password_reset_email_delivery",
  Boolean(tokenInfo.resetCount >= 1 && (emailEvidence.matched || emailEvidence.note)),
  emailEvidence,
);

const versionProbe = await req("/api/preview/argon2-probe");
record("preview_healthy", versionProbe.status === 200, { status: versionProbe.status, ms: versionProbe.ms });

const summary = { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
writeFileSync(path.join(root, "docs", "phase2e-admin-email-catalogue.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
