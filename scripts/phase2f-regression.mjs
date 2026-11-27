import { randomBytes } from "node:crypto";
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
      const n = p.slice(0, i);
      const v = p.slice(i + 1);
      if (!v || /Max-Age=0/i.test(c)) jar.delete(n);
      else jar.set(n, v);
    }
  }
}
async function timed(pathName, init = {}, timeout = 60000) {
  const headers = new Headers(init.headers || {});
  const c = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  if (c) headers.set("cookie", c);
  headers.set("origin", base);
  const t0 = performance.now();
  try {
    const r = await fetch(base + pathName, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeout),
      ...init,
      headers,
    });
    store(r);
    const text = await r.text();
    return {
      status: r.status,
      ms: Math.round(performance.now() - t0),
      text,
      location: r.headers.get("location"),
      cfRay: r.headers.get("cf-ray"),
      err1101: /Error 1101|Worker threw/i.test(text),
    };
  } catch (e) {
    return {
      status: 0,
      ms: Math.round(performance.now() - t0),
      text: "",
      error: e instanceof Error ? e.message.slice(0, 120) : String(e).slice(0, 120),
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
  for (const tag of html.matchAll(/<input\b[^>]*>/gi)) {
    const n = /name="([^"]+)"/i.exec(tag[0])?.[1];
    if (!n) continue;
    const v = /value="([^"]*)"/i.exec(tag[0])?.[1] ?? "";
    if (n.startsWith("$ACTION") || /type="hidden"/i.test(tag[0])) fields[n] = decode(v);
  }
  return fields;
}

const mongoPkg = readdirSync(path.join(previewRoot, "node_modules", ".pnpm")).find((n) => n.startsWith("mongodb@"));
const requireMongo = createRequire(
  path.join(previewRoot, "node_modules", ".pnpm", mongoPkg, "node_modules", "mongodb", "package.json"),
);
const { MongoClient, ObjectId } = requireMongo("mongodb");
const uri = process.env.MONGODB_URI || "";
const dbName = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri)?.[1] || "";
if (dbName !== "kashmiriloom-preview") throw new Error("refusing db");

const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8000 });
await client.connect();
const product = await client
  .db(dbName)
  .collection("products")
  .findOne({ _id: new ObjectId("6ad84e7cd6e0594cb5ded5df") }, { projection: { shortDescription: 1, status: 1, active: 1 } });
record("admin_db_marker", String(product?.shortDescription || "").includes("p2f-browser-save"), {
  status: product?.status,
  active: product?.active,
});
await client.close();

const shop = await timed("/shop");
record("shop_cache_marker", shop.status === 200 && shop.text.includes("p2f-browser-save"), {
  status: shop.status,
  ms: shop.ms,
  marker: shop.text.includes("p2f-browser-save"),
  err1101: shop.err1101,
  error: shop.error || null,
});

for (const n of [1, 2, 4, 8]) {
  const started = performance.now();
  const settled = await Promise.all(Array.from({ length: n }, () => timed("/shop")));
  const fails = settled.filter((x) => x.status !== 200 || x.err1101).length;
  record(`catalogue_${n}`, fails === 0, {
    fails,
    wallMs: Math.round(performance.now() - started),
    statuses: settled.map((x) => x.status),
  });
}

// Customer register/login/logout
jar.clear();
const email = `phase2f.reg.${Date.now()}@example.com`;
const password = `Aa1!${randomBytes(9).toString("hex")}`;
const regPage = await timed("/register");
const regForm = forms(regPage.text).find((f) => /name="email"/i.test(f) && /name="name"/i.test(f));
const regFd = new FormData();
for (const [k, v] of Object.entries(hidden(regForm || ""))) if (k.startsWith("$ACTION")) regFd.set(k, v);
regFd.set("name", "Phase Two F");
regFd.set("email", email);
regFd.set("password", password);
regFd.set("next", "/account");
const reg = await timed("/register", { method: "POST", body: regFd });
record("customer_register", [302, 303, 307].includes(reg.status), { status: reg.status, location: reg.location });

jar.clear();
const loginPage = await timed("/login");
const loginForm = forms(loginPage.text).find((f) => /name="email"/i.test(f));
const loginFd = new FormData();
for (const [k, v] of Object.entries(hidden(loginForm || ""))) if (k.startsWith("$ACTION")) loginFd.set(k, v);
loginFd.set("email", email);
loginFd.set("password", password);
const login = await timed("/login", { method: "POST", body: loginFd });
record("customer_login", [302, 303, 307].includes(login.status), { status: login.status, location: login.location });
const account = await timed("/account");
record("customer_session", account.status === 200 && /sign out/i.test(account.text), {
  status: account.status,
  hasSignOut: /sign out/i.test(account.text),
});
const logoutForm = forms(account.text).find((f) => /sign out|logout/i.test(f));
if (logoutForm) {
  const outFd = new FormData();
  for (const [k, v] of Object.entries(hidden(logoutForm))) if (k.startsWith("$ACTION")) outFd.set(k, v);
  const logout = await timed("/account", { method: "POST", body: outFd });
  record("customer_logout", [302, 303, 307].includes(logout.status) || logout.status === 200, {
    status: logout.status,
    location: logout.location,
  });
} else {
  record("customer_logout", false, { reason: "no logout form" });
}

// Mongo recovery unit (local)
const { connectionIsUsable, withDatabaseRetry, connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const mongoose = (await import("mongoose")).default;
await connectToDatabase();
const usable = connectionIsUsable(mongoose);
record("mongo_connection_usable", usable, {});
await mongoose.connection.close();
try {
  const recovered = await withDatabaseRetry(async () => {
    const { Product } = await import("@/lib/models/product");
    return Product.findOne({ slug: "nishat" }).select("slug").lean();
  });
  record("mongo_recovery_after_close", Boolean(recovered?.slug === "nishat"), { slug: recovered?.slug || null });
} catch (e) {
  record("mongo_recovery_after_close", false, {
    error: e instanceof Error ? e.message.slice(0, 120) : String(e).slice(0, 120),
  });
}
await disconnectDatabase().catch(() => {});

const out = {
  workerVersionHint: "see wrangler deployments",
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs/phase2f-regression.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed }));
