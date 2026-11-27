/**
 * Phase 3.1 — read-only probes for order confirmation / privacy / account gate.
 */
import { writeFileSync } from "node:fs";

const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const ref = "KL-PBVCXYJSL847GY2X";
const results = [];

function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

async function get(path, init = {}) {
  const t0 = performance.now();
  const res = await fetch(base + path, {
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
    ...init,
  });
  const text = await res.text();
  return {
    status: res.status,
    ms: Math.round(performance.now() - t0),
    location: res.headers.get("location"),
    text,
    title: /<title>([^<]+)/i.exec(text)?.[1] ?? null,
  };
}

const order1 = await get(`/orders/${ref}`);
const body = order1.text;
const mainish = body.includes(ref);
record("order_page_loads", order1.status === 200 && mainish, {
  status: order1.status,
  ms: order1.ms,
  title: order1.title,
});

const paidUi =
  /Payment[\s\S]{0,200}Paid/i.test(body) ||
  />Paid\.</.test(body) ||
  /payment was captured/i.test(body);
const unpaidUi = /This order is not paid/i.test(body);
record("paid_status_visible", paidUi && !unpaidUi, { paidUi, unpaidUi });

const hasProduct = /sozni|shawl|SKU|sku/i.test(body);
const hasQty = /quantity|×\s*\d|\bqty\b/i.test(body);
const hasPrice = /₹|INR|paise/i.test(body) || /\d{1,3}(,\d{3})+/.test(body);
record("line_items_visible", hasProduct || hasPrice, { hasProduct, hasQty, hasPrice });

const addressLeak = /Staging Lane|190001|1 Staging/i.test(body);
const emailLeak = /phase2f\.pay\.|@example\.com/i.test(body);
record("guest_pii_hidden_without_cookie", !addressLeak && !emailLeak, {
  addressLeak,
  emailLeak,
});

const order2 = await get(`/orders/${ref}`);
const paidAgain =
  /payment was captured/i.test(order2.text) ||
  (/Payment[\s\S]{0,200}Paid/i.test(order2.text) && !/This order is not paid/i.test(order2.text));
record("paid_persists_after_refresh", order2.status === 200 && paidAgain, {
  status: order2.status,
  ms: order2.ms,
});

const missing = await get("/orders/KL-DOESNOTEXIST0001");
record("unknown_reference_not_found", missing.status === 200 && /Order not found/i.test(missing.text), {
  status: missing.status,
  title: missing.title,
});

const account = await get("/account/orders");
record("account_orders_requires_auth", [302, 303, 307].includes(account.status) && /login/i.test(account.location || ""), {
  status: account.status,
  location: account.location,
});

const accountLogin = await get("/login?next=/account/orders");
record("login_next_account_orders", accountLogin.status === 200, {
  status: accountLogin.status,
  ms: accountLogin.ms,
});

const shop = await get("/shop");
record("shop_healthy", shop.status === 200, { status: shop.status, ms: shop.ms });

const out = {
  worker: base,
  reference: ref,
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync("docs/phase3-1-order-probe.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passed: out.passed, failed: out.failed }));
