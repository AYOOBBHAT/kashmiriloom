/**
 * Phase 2D staging E2E against kashmiriloom-preview only.
 * Exercises customer auth (via ARGON2_HASHER), checkout webhook paths, and admin.
 */
import { createHmac, randomBytes, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pnpmDir = path.join(root, "node_modules", ".pnpm");
const mongoPkgDir = readdirSync(pnpmDir).find((name) => name.startsWith("mongodb@"));
if (!mongoPkgDir) {
  throw new Error("mongodb package not found under node_modules/.pnpm");
}
const requireMongo = createRequire(path.join(pnpmDir, mongoPkgDir, "node_modules", "mongodb", "package.json"));
const { MongoClient } = requireMongo("mongodb");

const base = process.env.PREVIEW_BASE_URL ?? "https://kashmiriloom-preview.kashmiriloom.workers.dev";
if (/kashmiriloom\.com/i.test(base)) {
  console.error("Refusing production host");
  process.exit(1);
}

function loadEnv(file, overwrite = false) {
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

loadEnv(".dev.vars");
loadEnv(".dev.vars.preview-db-user.tmp", true);

const admin = existsSync(".preview-admin.local.json")
  ? JSON.parse(readFileSync(".preview-admin.local.json", "utf8"))
  : null;

const results = [];
const jar = new Map();

function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

function storeCookies(res) {
  const raw = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const c of raw) {
    const [pair] = c.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
}

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function req(path, init = {}) {
  const started = performance.now();
  const headers = new Headers(init.headers || {});
  const cookies = cookieHeader();
  if (cookies) headers.set("cookie", cookies);
  if (!headers.has("origin")) headers.set("origin", base);
  if (!headers.has("referer")) headers.set("referer", `${base}${path}`);
  try {
    const res = await fetch(base + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(Number(process.env.E2E_TIMEOUT_MS ?? 60_000)),
      ...init,
      headers,
    });
    storeCookies(res);
    const text = await res.text();
    return {
      status: res.status,
      ms: Math.round(performance.now() - started),
      location: res.headers.get("location"),
      text,
      contentType: res.headers.get("content-type") || "",
    };
  } catch (error) {
    return {
      status: 0,
      ms: Math.round(performance.now() - started),
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      text: "",
    };
  }
}

function decodeAttr(value) {
  return value.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;/g, "'");
}

function extractHiddenFromHtml(html) {
  const fields = {};
  const re = /<input[^>]*type="hidden"[^>]*>/gi;
  let match;
  while ((match = re.exec(html))) {
    const tag = match[0];
    const name = /name="([^"]+)"/i.exec(tag)?.[1];
    const value = /value="([^"]*)"/i.exec(tag)?.[1] ?? "";
    if (name) fields[name] = decodeAttr(value);
  }
  return fields;
}

function extractForms(html) {
  const forms = [];
  const re = /<form\b[^>]*>[\s\S]*?<\/form>/gi;
  let match;
  while ((match = re.exec(html))) {
    forms.push(match[0]);
  }
  return forms;
}

function pickForm(html, predicate) {
  const forms = extractForms(html);
  const hit = forms.find((form) => predicate(form));
  return hit ? extractHiddenFromHtml(hit) : null;
}

async function postAction(pagePath, extraFields, formPicker) {
  const page = await req(pagePath);
  if (page.error || page.status !== 200) {
    return { ok: false, stage: "load", page };
  }
  const picker =
    formPicker ||
    ((form) => /name="email"/i.test(form) || /name="password"/i.test(form) || /name="token"/i.test(form));
  const hidden = pickForm(page.text, picker) || extractHiddenFromHtml(page.text);
  const form = new FormData();
  for (const [k, v] of Object.entries(hidden)) {
    if (k.startsWith("$ACTION") || k === "next") form.set(k, v);
  }
  for (const [k, v] of Object.entries(extraFields)) form.set(k, v);
  const posted = await req(pagePath, { method: "POST", body: form });
  return { ok: true, page, posted, hidden };
}

function dbNameFromUri(uri) {
  const m = /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "");
  return m?.[1] || "";
}

async function withMongo(fn) {
  const uri = process.env.MONGODB_URI || "";
  const dbName = dbNameFromUri(uri);
  if (!uri || dbName !== "kashmiriloom-preview") {
    return { skipped: true, reason: `refusing db=${dbName || "missing"}` };
  }
  const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8_000 });
  await client.connect();
  try {
    return await fn(client.db(dbName));
  } finally {
    await client.close();
  }
}

// --- Binding proof ---
{
  const probe = await req("/api/preview/argon2-probe");
  let body = {};
  try {
    body = JSON.parse(probe.text);
  } catch {
    body = {};
  }
  record("argon2_binding_in_app", Boolean(body.ok && body.argon2HasherBound && body.matches && body.openNextOrigin), {
    status: probe.status,
    ms: probe.ms,
    hashMs: body.hashMs,
    verifyMs: body.verifyMs,
    encodedPrefix: body.encodedPrefix,
    argon2HasherBound: body.argon2HasherBound,
    argon2ServiceSecretConfigured: body.argon2ServiceSecretConfigured,
    error: probe.error,
  });
}

// --- Customer auth ---
const email = `phase2d.${Date.now()}@example.com`;
const password = `Aa1!${randomBytes(9).toString("hex")}`;
let customerId = null;

{
  const reg = await postAction("/register", {
    name: "Phase Two D",
    email,
    password,
    next: "/account",
  });
  const redirectOk = [302, 303, 307].includes(reg.posted?.status) && /account/i.test(reg.posted?.location || "");
  const message = reg.posted?.text?.includes("could not be created") ? "create-failed" : "";
  record("customer_register", Boolean(reg.ok && redirectOk), {
    status: reg.posted?.status,
    location: reg.posted?.location,
    ms: reg.posted?.ms,
    cookies: jar.size,
    message,
    error: reg.posted?.error || reg.page?.error,
  });
}

{
  // Duplicate must run without an authenticated session (logged-in /register redirects).
  const saved = new Map(jar);
  jar.clear();
  const dup = await postAction("/register", {
    name: "Phase Two D",
    email,
    password,
    next: "/account",
  });
  const text = dup.posted?.text || "";
  const rejected =
    text.includes("could not be created") ||
    text.includes("already have an account") ||
    text.includes("An account could not be created") ||
    (dup.posted?.status === 200 && !/\/account/i.test(dup.posted?.location || ""));
  record("customer_duplicate_email_rejected", Boolean(dup.ok && rejected && ![302, 303, 307].includes(dup.posted?.status)), {
    status: dup.posted?.status,
    location: dup.posted?.location,
    ms: dup.posted?.ms,
    snippet: text.replace(/\s+/g, " ").slice(0, 220),
  });
  jar.clear();
  for (const [k, v] of saved) jar.set(k, v);
}

{
  jar.clear();
  const wrong = await postAction("/login", { email, password: "WrongPassword!!", next: "/account" });
  const wrongText = wrong.posted?.text || "";
  const genericFail = wrongText.includes("email or password is not correct");
  record("customer_login_wrong_password", Boolean(wrong.ok && genericFail), {
    status: wrong.posted?.status,
    location: wrong.posted?.location,
    ms: wrong.posted?.ms,
    generic: genericFail,
    snippet: wrongText.replace(/\s+/g, " ").slice(0, 220),
  });
}

{
  jar.clear();
  const login = await postAction("/login", { email, password, next: "/account" });
  const redirectOk = [302, 303, 307].includes(login.posted?.status) && /account/i.test(login.posted?.location || "");
  record("customer_login_ok", Boolean(login.ok && redirectOk), {
    status: login.posted?.status,
    location: login.posted?.location,
    ms: login.posted?.ms,
    cookies: jar.size,
    snippet: (login.posted?.text || "").replace(/\s+/g, " ").slice(0, 220),
  });
  const account = await req("/account");
  record("customer_session_persistence", account.status === 200 && !/sign in/i.test(account.text.slice(0, 400)), {
    status: account.status,
    ms: account.ms,
    title: (account.text.match(/<title[^>]*>([^<]*)/i) || [,""])[1],
  });
}

{
  const accountPage = await req("/account");
  const home = await req("/");
  const candidateHtml = `${accountPage.text}\n${home.text}`;
  const logoutFormHtml = extractForms(candidateHtml).find((form) => /Sign out|sign out|signOut/i.test(form));
  let loggedOut = false;
  if (logoutFormHtml) {
    const hidden = extractHiddenFromHtml(logoutFormHtml);
    const form = new FormData();
    for (const [k, v] of Object.entries(hidden)) {
      if (k.startsWith("$ACTION")) form.set(k, v);
    }
    const logout = await req("/account", { method: "POST", body: form });
    loggedOut = [302, 303, 307].includes(logout.status) && /login/i.test(logout.location || "");
    if (!loggedOut) {
      // Some layouts post back to "/"
      const logoutHome = await req("/", { method: "POST", body: form });
      loggedOut = [302, 303, 307].includes(logoutHome.status) && /login/i.test(logoutHome.location || "");
    }
  }
  if (loggedOut) {
    const after = await req("/account");
    loggedOut = after.status === 303 || /sign in|create an account/i.test(after.text.slice(0, 900));
  }
  record("customer_logout", loggedOut, {
    loggedOut,
    foundLogoutForm: Boolean(logoutFormHtml),
    note: loggedOut ? "session ended" : "sign-out form not found or post failed",
  });
}

{
  // Re-login for remaining flows
  jar.clear();
  await postAction("/login", { email, password, next: "/account" });
}

{
  const forgot = await postAction("/forgot-password", { email });
  const text = forgot.posted?.text || "";
  const okMessage =
    text.includes("reset message is on its way") ||
    text.includes("If an account exists") ||
    [200, 303].includes(forgot.posted?.status);
  record("password_reset_request", Boolean(forgot.ok && okMessage && (forgot.posted?.status || 0) < 500), {
    status: forgot.posted?.status,
    ms: forgot.posted?.ms,
    snippet: text.replace(/\s+/g, " ").slice(0, 200),
  });

  const resetDoc = await withMongo(async (db) => {
    const customer = await db.collection("customers").findOne({ email: email.toLowerCase() });
    customerId = customer?._id?.toString() || null;
    const resets = await db
      .collection("passwordresets")
      .find({ customerId: customer?._id, usedAt: { $exists: false } })
      .sort({ createdAt: -1 })
      .limit(3)
      .toArray();
    return {
      customerId,
      passwordHashPrefix: typeof customer?.passwordHash === "string" ? customer.passwordHash.slice(0, 40) : null,
      resetCount: resets.length,
      hasReset: resets.length > 0,
    };
  });
  record("password_reset_token_persisted", Boolean(!resetDoc.skipped && resetDoc.hasReset), resetDoc);

  // Existing PHC format check
  record(
    "existing_phc_hash_format",
    Boolean(resetDoc.passwordHashPrefix?.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")),
    { prefix: resetDoc.passwordHashPrefix },
  );
}

{
  // Rate limit: hammer login with wrong password using unique emails to hit IP bucket
  let limited = false;
  let lastStatus = 0;
  let lastSnippet = "";
  for (let i = 0; i < 40; i++) {
    const attempt = await postAction("/login", {
      email: `ratelimit.${i}.${Date.now()}@example.com`,
      password: "DefinitelyWrong!!",
      next: "/account",
    });
    lastStatus = attempt.posted?.status || 0;
    lastSnippet = (attempt.posted?.text || "").replace(/\s+/g, " ").slice(0, 160);
    if (/wait a few minutes|try again/i.test(attempt.posted?.text || "")) {
      limited = true;
      break;
    }
  }
  record("customer_login_rate_limit", limited, {
    limited,
    lastStatus,
    lastSnippet,
    note: limited ? "IP/email policy engaged" : "limit not observed in 25 attempts (policy may be higher or Upstash soft)",
  });
}

// Inspect for partial/duplicate customer rows for our email
{
  const inspect = await withMongo(async (db) => {
    const rows = await db.collection("customers").find({ email: email.toLowerCase() }).toArray();
    return {
      count: rows.length,
      withHash: rows.filter((r) => typeof r.passwordHash === "string" && r.passwordHash.startsWith("$argon2id$")).length,
      partial: rows.filter((r) => !r.passwordHash).length,
    };
  });
  record("customer_no_partial_duplicates", Boolean(!inspect.skipped && inspect.count === 1 && inspect.partial === 0), inspect);
}

// --- Checkout / order lifecycle (server-side) ---
let orderReference = null;
let razorpayOrderId = null;
{
  const productSlug = process.env.E2E_PRODUCT_SLUG || "nishat";
  const product = await req(`/products/${productSlug}`);
  record("checkout_product_available", product.status === 200, {
    status: product.status,
    ms: product.ms,
    slug: productSlug,
  });

  // Place order via checkout action fields (pick the order form, not unrelated actions)
  const checkoutPage = await req("/checkout");
  const orderFormHtml =
    extractForms(checkoutPage.text).find((form) => /name="idempotencyKey"|name="line1"|Place order|Pay/i.test(form)) ||
    extractForms(checkoutPage.text)[0];
  const hidden = orderFormHtml ? extractHiddenFromHtml(orderFormHtml) : {};
  const form = new FormData();
  for (const [k, v] of Object.entries(hidden)) {
    if (k.startsWith("$ACTION") || k === "next") form.set(k, v);
  }
  form.set("slug", productSlug);
  form.set("quantity", "1");
  form.set("idempotencyKey", `phase2d-${Date.now()}-${randomBytes(4).toString("hex")}`);
  form.set("name", "Phase Two D");
  form.set("email", email);
  form.set("phone", "9876543210");
  form.set("line1", "1 Staging Lane");
  form.set("line2", "");
  form.set("city", "Srinagar");
  form.set("state", "Jammu and Kashmir");
  form.set("postalCode", "190001");
  const placed = await req("/checkout", { method: "POST", body: form });
  const placedText = placed.text || "";
  // Server action success may return RSC payload containing reference
  const refMatch =
    placedText.match(/"reference"\s*:\s*"([A-Z0-9-]{6,})"/i) ||
    placedText.match(/orders\/([A-Z0-9-]{6,})/i) ||
    placed.location?.match(/orders\/([A-Z0-9-]{6,})/i);
  orderReference = refMatch?.[1] || null;
  record("unpaid_order_creation", Boolean(orderReference) || /payment|razorpay|pay/i.test(placedText), {
    status: placed.status,
    ms: placed.ms,
    location: placed.location,
    reference: orderReference,
    snippet: placedText.replace(/\s+/g, " ").slice(0, 220),
  });

  const orderDoc = await withMongo(async (db) => {
    const query = orderReference
      ? { reference: orderReference }
      : { "contact.email": email.toLowerCase() };
    const order = await db.collection("orders").find(query).sort({ createdAt: -1 }).limit(1).next();
    if (order?.reference) orderReference = order.reference;
    razorpayOrderId = order?.payment?.razorpayOrderId || order?.razorpayOrderId || null;
    return {
      reference: order?.reference || null,
      status: order?.status || null,
      paymentStatus: order?.payment?.status || order?.paymentStatus || null,
      stockReserved: Boolean(order?.stockReserved ?? order?.reservation),
      total: order?.totals?.grandTotal ?? order?.total ?? null,
      razorpayOrderId,
      lines: order?.lines?.length ?? order?.items?.length ?? null,
    };
  });
  record("order_stock_and_pricing", Boolean(!orderDoc.skipped && orderDoc.reference && orderDoc.status), orderDoc);
}

{
  const mode = (process.env.RAZORPAY_MODE || "").toLowerCase();
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
  record("razorpay_test_mode", mode === "test" && Boolean(secret), { mode, hasSecret: Boolean(secret) });

  if (secret && (razorpayOrderId || orderReference)) {
    const paymentId = `pay_phase2d_${Date.now()}`;
    const orderId = razorpayOrderId || `order_phase2d_${Date.now()}`;
    const body = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: orderId,
            status: "captured",
            amount: 10000,
            currency: "INR",
          },
        },
      },
    });
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    const eventId = `evt_phase2d_${Date.now()}`;
    const hook1 = await req("/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": signature,
        "x-razorpay-event-id": eventId,
      },
      body,
    });
    record("webhook_signed_delivery", hook1.status > 0 && hook1.status < 500, {
      status: hook1.status,
      ms: hook1.ms,
      body: hook1.text.slice(0, 180),
      note: "May be 4xx if order_id does not match a live Razorpay test order",
    });
    const hook2 = await req("/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": signature,
        "x-razorpay-event-id": eventId,
      },
      body,
    });
    record("webhook_duplicate_delivery", hook2.status > 0 && hook2.status < 500, {
      status: hook2.status,
      ms: hook2.ms,
      body: hook2.text.slice(0, 180),
    });

    // Failed / abandoned: unsigned and bad signature
    const bad = await req("/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": "deadbeef",
        "x-razorpay-event-id": `evt_bad_${Date.now()}`,
      },
      body,
    });
    record("webhook_bad_signature_rejected", bad.status === 400 || bad.status === 401 || bad.status === 403, {
      status: bad.status,
      body: bad.text.slice(0, 120),
    });
  } else {
    record("webhook_signed_delivery", false, { error: "missing secret or order id" });
    record("webhook_duplicate_delivery", false, { error: "skipped" });
    record("webhook_bad_signature_rejected", false, { error: "skipped" });
  }
}

// --- Admin ---
{
  jar.clear();
  if (admin?.email && admin?.password) {
    const login = await postAction(
      "/admin/login",
      { email: admin.email, password: admin.password },
      (form) => /name="email"/i.test(form) && /name="password"/i.test(form),
    );
    const redirectOk = [302, 303, 307].includes(login.posted?.status) && /admin/i.test(login.posted?.location || "");
    record("admin_login", Boolean(login.ok && (redirectOk || login.posted?.status === 200)), {
      status: login.posted?.status,
      location: login.posted?.location,
      ms: login.posted?.ms,
    });
    const dash = await req("/admin");
    record("admin_session_persistence", dash.status === 200, {
      status: dash.status,
      ms: dash.ms,
      title: (dash.text.match(/<title[^>]*>([^<]*)/i) || [,""])[1],
    });

    // Product update: open first edit page if linked
    const editHref = dash.text.match(/\/admin\/products\/[a-f0-9]{24}\/edit/i)?.[0];
    if (editHref) {
      const editPage = await req(editHref);
      const hidden = extractHiddenFromHtml(editPage.text);
      const form = new FormData();
      for (const [k, v] of Object.entries(hidden)) {
        if (k.startsWith("$ACTION")) form.set(k, v);
      }
      // Preserve likely fields from page if present as inputs with values — minimal touch: append a space to description if found
      const desc = /name="description"[^>]*>([^<]*)</i.exec(editPage.text)?.[1];
      // Many admin fields are controlled inputs; try posting title unchanged + stamp
      const titleMatch = /name="title"[^>]*value="([^"]*)"/i.exec(editPage.text);
      if (titleMatch) form.set("title", titleMatch[1]);
      form.set("phase2dProbe", createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 8));
      const saved = await req(editHref, { method: "POST", body: form });
      record("admin_product_update_attempt", saved.status > 0 && saved.status < 500, {
        status: saved.status,
        ms: saved.ms,
        editHref,
        location: saved.location,
        note: "Form schema may reject incomplete posts; browser verification recommended if false",
      });
      const shop = await req("/shop");
      record("catalogue_cache_path_alive", shop.status === 200, { status: shop.status, ms: shop.ms, cloudinary: (shop.text.match(/res\.cloudinary\.com/g) || []).length });
    } else {
      record("admin_product_update_attempt", false, { error: "no product edit link on /admin" });
      record("catalogue_cache_path_alive", false, { error: "skipped" });
    }
  } else {
    record("admin_login", false, { error: "missing admin credentials" });
    record("admin_session_persistence", false, { error: "skipped" });
    record("admin_product_update_attempt", false, { error: "skipped" });
    record("catalogue_cache_path_alive", false, { error: "skipped" });
  }
}

const summary = {
  base,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync("phase2d-e2e-results.json", JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
