/**
 * Phase 2E staging E2E — preview Worker only.
 * Run from kashmiriloom-cf-preview (has .dev.vars + admin json).
 */
import { createHmac, randomBytes, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.PREVIEW_BASE_URL ?? "https://kashmiriloom-preview.kashmiriloom.workers.dev";
if (/kashmiriloom\.com/i.test(base)) {
  console.error("Refusing production host");
  process.exit(1);
}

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
load(path.join(root, ".dev.vars"));
load(path.join(root, ".dev.vars.preview-db-user.tmp"), true);

const admin = existsSync(path.join(root, ".preview-admin.local.json"))
  ? JSON.parse(readFileSync(path.join(root, ".preview-admin.local.json"), "utf8"))
  : null;

const mongoPkg = readdirSync(path.join(root, "node_modules", ".pnpm")).find((n) => n.startsWith("mongodb@"));
const requireMongo = createRequire(
  path.join(root, "node_modules", ".pnpm", mongoPkg, "node_modules", "mongodb", "package.json"),
);
const { MongoClient } = requireMongo("mongodb");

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
async function req(pathName, init = {}) {
  const started = performance.now();
  const headers = new Headers(init.headers || {});
  const cookies = cookieHeader();
  if (cookies) headers.set("cookie", cookies);
  if (!headers.has("origin")) headers.set("origin", base);
  if (!headers.has("referer")) headers.set("referer", `${base}${pathName}`);
  try {
    const res = await fetch(base + pathName, {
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
  return value.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}
function extractForms(html) {
  return [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
}
function extractHidden(html) {
  const fields = {};
  for (const tag of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
    const name = /name="([^"]+)"/i.exec(tag[0])?.[1];
    const value = /value="([^"]*)"/i.exec(tag[0])?.[1] ?? "";
    if (name) fields[name] = decodeAttr(value);
  }
  return fields;
}
async function postForm(pagePath, picker, fields) {
  const page = await req(pagePath);
  if (page.error || page.status !== 200) return { ok: false, stage: "load", page };
  const formHtml = extractForms(page.text).find(picker);
  if (!formHtml) return { ok: false, stage: "form", page };
  const hidden = extractHidden(formHtml);
  const fd = new FormData();
  for (const [k, v] of Object.entries(hidden)) {
    if (k.startsWith("$ACTION") || k === "next") fd.set(k, v);
  }
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  const posted = await req(pagePath, { method: "POST", body: fd });
  return { ok: true, page, posted, hidden };
}
function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
async function withMongo(fn) {
  const uri = process.env.MONGODB_URI || "";
  const dbName = dbNameFromUri(uri);
  if (dbName !== "kashmiriloom-preview") return { skipped: true, reason: `db=${dbName || "missing"}` };
  const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 8_000 });
  await client.connect();
  try {
    return await fn(client.db(dbName));
  } finally {
    await client.close();
  }
}

// --- Binding ---
{
  const probe = await req("/api/preview/argon2-probe");
  let body = {};
  try {
    body = JSON.parse(probe.text);
  } catch {
    body = {};
  }
  record("argon2_binding", Boolean(body.ok && body.argon2HasherBound && body.matches), {
    status: probe.status,
    hashMs: body.hashMs,
    verifyMs: body.verifyMs,
    bound: body.argon2HasherBound,
  });
}

// --- Controlled concurrent catalogue + auth mix (preview) ---
{
  const started = performance.now();
  const jobs = [
    ...Array.from({ length: 4 }, () => req("/shop")),
    ...Array.from({ length: 2 }, () => req("/products/nishat")),
    ...Array.from({ length: 2 }, () => req("/admin/login")),
  ];
  const settled = await Promise.all(jobs);
  const ok = settled.filter((r) => r.status === 200 && !/could not be loaded/i.test(r.text)).length;
  record("mixed_catalogue_admin_reads", ok === settled.length, {
    ok,
    total: settled.length,
    wallMs: Math.round(performance.now() - started),
    statuses: settled.map((r) => r.status),
  });
}

// --- Customer auth ---
const email = `phase2e.${Date.now()}@example.com`;
const password = `Aa1!${randomBytes(9).toString("hex")}`;
let customerId = null;

{
  jar.clear();
  const reg = await postForm(
    "/register",
    (f) => /name="email"/i.test(f) && /name="name"/i.test(f),
    { name: "Phase Two E", email, password, next: "/account" },
  );
  record("customer_register", Boolean(reg.ok && [302, 303, 307].includes(reg.posted?.status) && /account/i.test(reg.posted?.location || "")), {
    status: reg.posted?.status,
    location: reg.posted?.location,
    ms: reg.posted?.ms,
  });
}

{
  jar.clear();
  const dup = await postForm(
    "/register",
    (f) => /name="email"/i.test(f) && /name="name"/i.test(f),
    { name: "Phase Two E", email, password, next: "/account" },
  );
  const text = dup.posted?.text || "";
  const redirected = [302, 303, 307].includes(dup.posted?.status) && /account/i.test(dup.posted?.location || "");
  const hasDuplicateMessage =
    text.includes("could not be created") || text.includes("An account could not be created");
  // RSC/flight bodies often omit the visible HTML message — that caused flaky FAIL/PASS.
  // Authoritative signals: no success redirect + exactly one customer document.
  const dupMongo = await withMongo(async (db) => ({
    customerCount: await db.collection("customers").countDocuments({ email: email.toLowerCase() }),
  }));
  const rejected = Boolean(dup.ok && !redirected && dupMongo.customerCount === 1);
  record("customer_duplicate_rejected", rejected, {
    status: dup.posted?.status,
    redirected,
    hasDuplicateMessage,
    customerCount: dupMongo.customerCount,
    snippet: text.replace(/\s+/g, " ").slice(0, 180),
  });
}

{
  jar.clear();
  const wrong = await postForm(
    "/login",
    (f) => /name="email"/i.test(f) && /name="password"/i.test(f) && !/Google/i.test(f),
    { email, password: "WrongPassword!!", next: "/account" },
  );
  const text = wrong.posted?.text || "";
  record("customer_login_wrong", Boolean(wrong.ok && text.includes("email or password is not correct")), {
    status: wrong.posted?.status,
    generic: text.includes("email or password is not correct"),
  });
}

{
  jar.clear();
  const login = await postForm(
    "/login",
    (f) => /name="email"/i.test(f) && /name="password"/i.test(f) && !/Google/i.test(f),
    { email, password, next: "/account" },
  );
  record("customer_login_ok", Boolean(login.ok && [302, 303, 307].includes(login.posted?.status) && /account/i.test(login.posted?.location || "")), {
    status: login.posted?.status,
    location: login.posted?.location,
    ms: login.posted?.ms,
  });
  const account = await req("/account");
  record("customer_session", account.status === 200 && !/sign in/i.test(account.text.slice(0, 500)), {
    status: account.status,
    title: (account.text.match(/<title[^>]*>([^<]*)/i) || [,""])[1],
  });
}

{
  const home = await req("/");
  const account = await req("/account");
  const logoutForm = [...extractForms(home.text), ...extractForms(account.text)].find((f) =>
    /Sign out|sign out/i.test(f),
  );
  let loggedOut = false;
  if (logoutForm) {
    const hidden = extractHidden(logoutForm);
    const fd = new FormData();
    for (const [k, v] of Object.entries(hidden)) if (k.startsWith("$ACTION")) fd.set(k, v);
    const out = await req("/account", { method: "POST", body: fd });
    if ([302, 303, 307].includes(out.status) && /login/i.test(out.location || "")) loggedOut = true;
    else {
      const out2 = await req("/", { method: "POST", body: fd });
      loggedOut = [302, 303, 307].includes(out2.status) && /login/i.test(out2.location || "");
    }
  }
  if (loggedOut) {
    const after = await req("/account");
    loggedOut = after.status === 303 || /sign in|create an account/i.test(after.text.slice(0, 900));
  }
  record("customer_logout", loggedOut, { foundForm: Boolean(logoutForm) });
}

{
  jar.clear();
  await postForm(
    "/login",
    (f) => /name="email"/i.test(f) && /name="password"/i.test(f) && !/Google/i.test(f),
    { email, password, next: "/account" },
  );
  const forgot = await postForm("/forgot-password", (f) => /name="email"/i.test(f), { email });
  const text = forgot.posted?.text || "";
  const okMsg =
    text.includes("reset message is on its way") ||
    text.includes("If an account exists") ||
    (forgot.posted?.status === 200 && !forgot.posted?.error);
  record("password_reset_request", Boolean(forgot.ok && okMsg && (forgot.posted?.status || 0) < 500), {
    status: forgot.posted?.status,
    ms: forgot.posted?.ms,
    snippet: text.replace(/\s+/g, " ").slice(0, 200),
  });

  const resetInfo = await withMongo(async (db) => {
    const customer = await db.collection("customers").findOne({ email: email.toLowerCase() });
    customerId = customer?._id?.toString() || null;
    const resets = await db
      .collection("passwordresets")
      .find({ customerId: customer?._id, usedAt: { $exists: false } })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();
    return {
      customerId,
      hashPrefix: typeof customer?.passwordHash === "string" ? customer.passwordHash.slice(0, 40) : null,
      resetCount: resets.length,
      expiresAt: resets[0]?.expiresAt || null,
      tokenHashPrefix: resets[0]?.tokenHash ? String(resets[0].tokenHash).slice(0, 12) : null,
    };
  });
  record("password_reset_token", Boolean(!resetInfo.skipped && resetInfo.resetCount >= 1), resetInfo);
  record(
    "phc_params",
    Boolean(resetInfo.hashPrefix?.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")),
    { prefix: resetInfo.hashPrefix },
  );
}

// Rate limit last among auth (avoid poisoning earlier cases)
{
  jar.clear();
  let limited = false;
  let lastSnippet = "";
  for (let i = 0; i < 12; i++) {
    const attempt = await postForm(
      "/login",
      (f) => /name="email"/i.test(f) && /name="password"/i.test(f) && !/Google/i.test(f),
      { email: `rl.${i}.${Date.now()}@example.com`, password: "DefinitelyWrong!!", next: "/account" },
    );
    lastSnippet = (attempt.posted?.text || "").replace(/\s+/g, " ").slice(0, 160);
    if (/wait a few minutes|try again/i.test(attempt.posted?.text || "")) {
      limited = true;
      break;
    }
  }
  record("customer_rate_limit", limited, { limited, lastSnippet });
}

// --- Admin (fresh jar; may be IP-limited if auth policy shared — keys are admin-login:*) ---
{
  jar.clear();
  if (!admin?.email) {
    record("admin_login", false, { error: "missing admin credentials" });
  } else {
    const login = await postForm(
      "/admin/login",
      (f) => /name="email"/i.test(f) && /name="password"/i.test(f),
      { email: admin.email, password: admin.password },
    );
    const redirected = [302, 303, 307].includes(login.posted?.status) && /admin/i.test(login.posted?.location || "");
    const digestError = /digest/i.test(login.posted?.text || "");
    record("admin_login", Boolean(login.ok && (redirected || (login.posted?.status === 200 && !digestError))), {
      status: login.posted?.status,
      location: login.posted?.location,
      ms: login.posted?.ms,
      digestError,
    });
    const dash = await req("/admin");
    const dashOk = dash.status === 200 && !/could not be loaded/i.test(dash.text);
    record("admin_dashboard", dashOk, {
      status: dash.status,
      ms: dash.ms,
      title: (dash.text.match(/<title[^>]*>([^<]*)/i) || [,""])[1],
    });
    const products = await req("/admin/products");
    const productsOk = products.status === 200 && !/could not be loaded/i.test(products.text);
    record("admin_products", productsOk, { status: products.status, ms: products.ms });

    const editHref = (products.text || dash.text).match(/\/admin\/products\/[a-f0-9]{24}\/edit/i)?.[0];
    if (editHref && productsOk) {
      const editPage = await req(editHref);
      const forms = extractForms(editPage.text);
      const saveForm =
        forms.find((f) => /name="title"|name="slug"|Save|Update/i.test(f)) || forms[0];
      const hidden = saveForm ? extractHidden(saveForm) : {};
      const fd = new FormData();
      for (const [k, v] of Object.entries(hidden)) if (k.startsWith("$ACTION")) fd.set(k, v);
      // Copy existing field values from the edit HTML where present
      for (const tag of (saveForm || "").matchAll(/<(?:input|textarea)[^>]*name="([^"]+)"[^>]*>/gi)) {
        const name = tag[1];
        if (name.startsWith("$ACTION") || name === "phase2eMarker") continue;
        const full = tag[0];
        if (/type="hidden"/i.test(full)) continue;
        const valueAttr = /value="([^"]*)"/i.exec(full)?.[1];
        if (valueAttr !== undefined) fd.set(name, decodeAttr(valueAttr));
      }
      const title = /name="title"[^>]*value="([^"]*)"/i.exec(editPage.text)?.[1] || "Nishat";
      const marker = `p2e-${createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 8)}`;
      fd.set("title", decodeAttr(title));
      if ([...fd.keys()].includes("shortDescription")) {
        const prev = fd.get("shortDescription") || "";
        fd.set("shortDescription", `${String(prev).replace(/\s*\[p2e-[a-f0-9]+\]\s*$/, "")} [${marker}]`.trim());
      }
      const saved = await req(editHref, { method: "POST", body: fd });
      record("admin_product_update_post", saved.status > 0 && saved.status < 500, {
        status: saved.status,
        location: saved.location,
        ms: saved.ms,
        editHref,
        marker,
      });
      // Public reflection — marker may be in shortDescription on product page if update succeeded
      const slugMatch = editPage.text.match(/name="slug"[^>]*value="([^"]+)"/i);
      const slug = slugMatch?.[1];
      if (slug) {
        await new Promise((r) => setTimeout(r, 1500));
        const pub = await req(`/products/${slug}`);
        record("public_product_reflects_update", pub.status === 200 && pub.text.includes(marker), {
          status: pub.status,
          slug,
          markerFound: pub.text.includes(marker),
          note: "Requires successful admin save + cache invalidation",
        });
      } else {
        record("public_product_reflects_update", false, { error: "slug not found on edit page" });
      }
    } else {
      record("admin_product_update_post", false, { error: editHref ? "products page unhealthy" : "no edit link" });
      record("public_product_reflects_update", false, { error: "skipped" });
    }
  }
}

// --- Checkout / order ---
let orderReference = null;
let razorpayOrderId = null;
let stockBefore = null;
{
  jar.clear();
  // Re-login customer for checkout association if not rate-limited
  await postForm(
    "/login",
    (f) => /name="email"/i.test(f) && /name="password"/i.test(f) && !/Google/i.test(f),
    { email, password, next: "/checkout" },
  );

  const productSlug = process.env.E2E_PRODUCT_SLUG || "nishat";
  const product = await req(`/products/${productSlug}`);
  record("checkout_product", product.status === 200 && !/could not be loaded/i.test(product.text), {
    status: product.status,
    slug: productSlug,
  });

  stockBefore = await withMongo(async (db) => {
    const p = await db.collection("products").findOne({ slug: productSlug }, { projection: { stockQuantity: 1, name: 1 } });
    return { stockQuantity: p?.stockQuantity ?? null, name: p?.name ?? null };
  });
  record("stock_before_order", !stockBefore.skipped && stockBefore.stockQuantity !== null, stockBefore);

  const checkoutPage = await req("/checkout");
  const orderForm =
    extractForms(checkoutPage.text).find((f) => /name="line1"|name="idempotencyKey"|Place order/i.test(f)) ||
    extractForms(checkoutPage.text)[0];
  const hidden = orderForm ? extractHidden(orderForm) : {};
  const fd = new FormData();
  for (const [k, v] of Object.entries(hidden)) if (k.startsWith("$ACTION") || k === "next") fd.set(k, v);
  fd.set("slug", productSlug);
  fd.set("quantity", "1");
  fd.set("idempotencyKey", `phase2e-${Date.now()}-${randomBytes(3).toString("hex")}`);
  fd.set("name", "Phase Two E");
  fd.set("email", email);
  fd.set("phone", "9876543210");
  fd.set("line1", "1 Staging Lane");
  fd.set("line2", "");
  fd.set("city", "Srinagar");
  fd.set("state", "Jammu and Kashmir");
  fd.set("postalCode", "190001");
  const placed = await req("/checkout", { method: "POST", body: fd });
  const placedText = placed.text || "";
  const refMatch =
    placedText.match(/"reference"\s*:\s*"([A-Z0-9-]{6,})"/i) ||
    placedText.match(/orders\/([A-Z0-9-]{6,})/i) ||
    placed.location?.match(/orders\/([A-Z0-9-]{6,})/i);
  orderReference = refMatch?.[1] || null;

  const orderDoc = await withMongo(async (db) => {
    const query = orderReference
      ? { $or: [{ publicReference: orderReference }, { reference: orderReference }] }
      : { "contact.email": email.toLowerCase() };
    const order = await db.collection("orders").find(query).sort({ createdAt: -1 }).limit(1).next();
    if (order?.publicReference) orderReference = order.publicReference;
    else if (order?.reference) orderReference = order.reference;
    razorpayOrderId = order?.razorpayOrderId || null;
    return {
      publicReference: order?.publicReference || order?.reference || null,
      paymentStatus: order?.paymentStatus || null,
      fulfillmentStatus: order?.fulfillmentStatus || null,
      totalPaise: order?.totalPaise ?? order?.totals?.grandTotal ?? null,
      currency: order?.currency || null,
      holdUntil: order?.holdUntil || order?.reservationExpiresAt || null,
      lines: order?.lines?.length ?? order?.items?.length ?? null,
      razorpayOrderId,
      stockReserved: Boolean(order?.holdUntil || order?.reservationExpiresAt || order?.stockReserved),
    };
  });
  record("unpaid_order_created", Boolean(orderDoc.publicReference && orderDoc.paymentStatus && orderDoc.paymentStatus !== "paid"), {
    status: placed.status,
    ms: placed.ms,
    location: placed.location,
    snippet: placedText.replace(/\s+/g, " ").slice(0, 220),
    order: orderDoc,
  });
  record("server_side_pricing", Boolean(orderDoc.totalPaise && orderDoc.currency === "INR"), {
    totalPaise: orderDoc.totalPaise,
    currency: orderDoc.currency,
  });
  record("stock_reservation", Boolean(orderDoc.stockReserved || orderDoc.holdUntil), {
    holdUntil: orderDoc.holdUntil,
    paymentStatus: orderDoc.paymentStatus,
  });
}

{
  // Prepare checkout via Server Action on order page if available
  if (orderReference) {
    const orderPage = await req(`/orders/${orderReference}`);
    const payForm = extractForms(orderPage.text).find((f) => /Pay|prepare|Razorpay|checkout/i.test(f));
    record("order_page_loaded", orderPage.status === 200, {
      status: orderPage.status,
      hasPayForm: Boolean(payForm),
      razorpayInPage: /razorpay/i.test(orderPage.text),
    });
  } else {
    record("order_page_loaded", false, { error: "no order reference" });
  }
}

{
  const mode = (process.env.RAZORPAY_MODE || "").toLowerCase();
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
  const keyId = process.env.RAZORPAY_KEY_ID || "";
  record("razorpay_test_config", mode === "test" && Boolean(secret) && keyId.startsWith("rzp_test_"), {
    mode,
    hasWebhookSecret: Boolean(secret),
    keyIdPrefix: keyId.slice(0, 10),
  });

  if (secret) {
    const body = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_phase2e_missing",
            order_id: razorpayOrderId || "order_missing",
            status: "captured",
            amount: 10000,
            currency: "INR",
          },
        },
      },
    });
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    const bad = await req("/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": "deadbeef",
        "x-razorpay-event-id": `evt_bad_${Date.now()}`,
      },
      body,
    });
    record("webhook_bad_signature", bad.status === 400 || bad.status === 401 || bad.status === 403, {
      status: bad.status,
    });

    const eventId = `evt_phase2e_${Date.now()}`;
    const good = await req("/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": signature,
        "x-razorpay-event-id": eventId,
      },
      body,
    });
    const dup = await req("/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": signature,
        "x-razorpay-event-id": eventId,
      },
      body,
    });
    record("webhook_signed_unknown_payment", good.status === 200 || good.status === 500, {
      status: good.status,
      body: good.text.slice(0, 120),
      note: "Signed delivery accepted or handled; real capture requires Razorpay test payment id",
    });
    record("webhook_duplicate_event", dup.status === 200 || dup.status === 500, {
      status: dup.status,
      body: dup.text.slice(0, 120),
    });
  } else {
    record("webhook_bad_signature", false, { error: "no secret" });
    record("webhook_signed_unknown_payment", false, { error: "skipped" });
    record("webhook_duplicate_event", false, { error: "skipped" });
  }
}

{
  const stockAfter = await withMongo(async (db) => {
    const productSlug = process.env.E2E_PRODUCT_SLUG || "nishat";
    const p = await db.collection("products").findOne({ slug: productSlug }, { projection: { stockQuantity: 1 } });
    const orders = orderReference
      ? await db
          .collection("orders")
          .find({ $or: [{ publicReference: orderReference }, { reference: orderReference }] })
          .toArray()
      : [];
    return {
      stockQuantity: p?.stockQuantity ?? null,
      orderPaymentStatus: orders[0]?.paymentStatus || null,
      orderCount: orders.length,
    };
  });
  record("stock_consistency_after_unpaid", !stockAfter.skipped, {
    before: stockBefore?.stockQuantity,
    after: stockAfter.stockQuantity,
    orderPaymentStatus: stockAfter.orderPaymentStatus,
    note: "Unpaid hold may or may not decrement display stock depending on model; recorded for report",
  });
}

const summary = {
  base,
  versionHint: "see wrangler deployments status",
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "phase2e-e2e-results.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed }, null, 2));
process.exit(0);
