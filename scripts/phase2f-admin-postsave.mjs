/**
 * Phase 2F — reproduce admin post-save 500 and capture per-step evidence.
 * Staging preview Worker + kashmiriloom-preview only.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const previewRoot = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const PRODUCT_ID = "6ad84e7cd6e0594cb5ded5df";
const EDIT = `/admin/products/${PRODUCT_ID}/edit`;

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

const steps = [];
const jar = new Map();
function record(step, ok, detail = {}) {
  const row = { step, ok, at: new Date().toISOString(), ...detail };
  steps.push(row);
  console.log(JSON.stringify(row));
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
      signal: AbortSignal.timeout(90_000),
      ...init,
      headers,
    });
    store(res);
    const text = await res.text();
    return {
      status: res.status,
      ms: Math.round(performance.now() - t0),
      location: res.headers.get("location"),
      cfRay: res.headers.get("cf-ray"),
      cfCache: res.headers.get("cf-cache-status"),
      xOpenNext: res.headers.get("x-opennext"),
      text,
      snippet: text.replace(/\s+/g, " ").slice(0, 280),
      couldNotLoad: /could not be loaded/i.test(text),
      connectionClosed: /Connection closed/i.test(text),
      err1101: /Error 1101|Worker threw/i.test(text),
      catalogueUnavailable: /catalogue is temporarily unavailable|Administrator sign-in is not configured|database/i.test(text),
    };
  } catch (error) {
    return {
      status: 0,
      ms: Math.round(performance.now() - t0),
      error: error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160),
      text: "",
      snippet: "",
      couldNotLoad: true,
      connectionClosed: /Connection closed/i.test(String(error)),
      err1101: false,
      catalogueUnavailable: false,
    };
  }
}
function forms(html) {
  return [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
}
function decode(v) {
  return v.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'");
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
function fillProductForm(saveForm, marker) {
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
  const prev = String(body.get("shortDescription") || "");
  body.set("shortDescription", `${prev.replace(/\s*\[p2f-[a-z0-9]+\]\s*$/i, "").replace(/\s*\[p2e-[a-z0-9]+\]\s*$/i, "")} [${marker}]`.trim());
  return body;
}
function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
async function withMongo(fn) {
  const uri = process.env.MONGODB_URI || "";
  const dbName = dbNameFromUri(uri);
  if (dbName !== "kashmiriloom-preview") throw new Error(`refusing db ${dbName}`);
  const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8_000 });
  await client.connect();
  try {
    return await fn(client.db(dbName));
  } finally {
    await client.close();
  }
}

async function oneCycle(cycle) {
  jar.clear();
  const loginPage = await req("/admin/login");
  record(`c${cycle}.login_page`, loginPage.status === 200, {
    status: loginPage.status,
    ms: loginPage.ms,
    cfRay: loginPage.cfRay,
  });
  const form = forms(loginPage.text).find((f) => /name="email"/i.test(f));
  const fd = new FormData();
  for (const [k, v] of Object.entries(hidden(form || ""))) if (k.startsWith("$ACTION")) fd.set(k, v);
  fd.set("email", admin.email);
  fd.set("password", admin.password);
  const login = await req("/admin/login", { method: "POST", body: fd });
  record(`c${cycle}.session_create`, [302, 303, 307].includes(login.status), {
    status: login.status,
    location: login.location,
    ms: login.ms,
    cfRay: login.cfRay,
    hasAdminCookie: [...jar.keys()].some((k) => /admin/i.test(k)),
  });

  const preDash = await req("/admin");
  record(`c${cycle}.session_validate_pre`, preDash.status === 200 && !preDash.err1101, {
    status: preDash.status,
    ms: preDash.ms,
    cfRay: preDash.cfRay,
    connectionClosed: preDash.connectionClosed,
    catalogueUnavailable: preDash.catalogueUnavailable,
    snippet: preDash.snippet,
  });

  const edit = await req(EDIT);
  record(`c${cycle}.edit_form`, edit.status === 200, {
    status: edit.status,
    ms: edit.ms,
    cfRay: edit.cfRay,
    connectionClosed: edit.connectionClosed,
    err1101: edit.err1101,
  });
  if (edit.status !== 200) return;

  const marker = `p2f-${Date.now().toString(36)}`;
  const saveForm = forms(edit.text).find((f) => /name="name"|name="slug"/i.test(f)) || forms(edit.text)[0];
  const body = fillProductForm(saveForm, marker);
  const saved = await req(EDIT, { method: "POST", body });
  record(`c${cycle}.product_update`, [302, 303, 307].includes(saved.status) && /saved=updated/i.test(saved.location || ""), {
    status: saved.status,
    location: saved.location,
    ms: saved.ms,
    cfRay: saved.cfRay,
    marker,
    connectionClosed: saved.connectionClosed,
    err1101: saved.err1101,
    snippet: saved.snippet,
  });

  const dbCheck = await withMongo(async (db) => {
    const { ObjectId } = requireMongo("mongodb");
    const byId = await db.collection("products").findOne(
      { _id: new ObjectId(PRODUCT_ID) },
      { projection: { shortDescription: 1, status: 1, active: 1, updatedAt: 1 } },
    );
    return {
      hasMarker: String(byId?.shortDescription || "").includes(marker),
      status: byId?.status,
      active: byId?.active,
      updatedAt: byId?.updatedAt || null,
    };
  });
  record(`c${cycle}.mongo_write`, Boolean(dbCheck.hasMarker && dbCheck.status === "active"), dbCheck);

  // Immediate post-save session request (the failing case in 2E)
  const postDash = await req("/admin");
  record(`c${cycle}.session_post_save`, postDash.status === 200 && !postDash.err1101 && !postDash.couldNotLoad, {
    status: postDash.status,
    ms: postDash.ms,
    cfRay: postDash.cfRay,
    connectionClosed: postDash.connectionClosed,
    catalogueUnavailable: postDash.catalogueUnavailable,
    err1101: postDash.err1101,
    snippet: postDash.snippet,
  });

  // Follow-up edit page (also uses session + product read)
  const postEdit = await req(`${EDIT}?saved=updated`);
  record(`c${cycle}.edit_post_save`, postEdit.status === 200 && !postEdit.err1101, {
    status: postEdit.status,
    ms: postEdit.ms,
    cfRay: postEdit.cfRay,
    connectionClosed: postEdit.connectionClosed,
    err1101: postEdit.err1101,
    snippet: postEdit.snippet,
  });

  const shop = await req("/shop");
  record(`c${cycle}.shop_after_revalidate`, shop.status === 200 && !shop.couldNotLoad, {
    status: shop.status,
    ms: shop.ms,
    cfRay: shop.cfRay,
    markerInShop: shop.text.includes(marker),
    connectionClosed: shop.connectionClosed,
    err1101: shop.err1101,
    error: shop.error || null,
  });

  // Second consecutive update without re-login
  if (postEdit.status === 200) {
    const marker2 = `p2f-${Date.now().toString(36)}b`;
    const saveForm2 = forms(postEdit.text).find((f) => /name="name"|name="slug"/i.test(f)) || forms(postEdit.text)[0];
    const body2 = fillProductForm(saveForm2, marker2);
    const saved2 = await req(EDIT, { method: "POST", body: body2 });
    record(`c${cycle}.product_update_2`, [302, 303, 307].includes(saved2.status) && /saved=updated/i.test(saved2.location || ""), {
      status: saved2.status,
      location: saved2.location,
      ms: saved2.ms,
      cfRay: saved2.cfRay,
      marker: marker2,
    });
    const postDash2 = await req("/admin");
    record(`c${cycle}.session_after_update_2`, postDash2.status === 200 && !postDash2.err1101, {
      status: postDash2.status,
      ms: postDash2.ms,
      cfRay: postDash2.cfRay,
      connectionClosed: postDash2.connectionClosed,
      err1101: postDash2.err1101,
      snippet: postDash2.snippet,
    });
  }
}

await oneCycle(1);
await new Promise((r) => setTimeout(r, 1500));
await oneCycle(2);

const out = {
  worker: base,
  productId: PRODUCT_ID,
  passed: steps.filter((s) => s.ok).length,
  failed: steps.filter((s) => !s.ok).length,
  steps,
};
writeFileSync(path.join(root, "docs/phase2f-admin-postsave.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed }));
