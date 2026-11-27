/**
 * Phase 2F A/B/C — mutation+invalidation via preview API, then measure follow-ups.
 * Usage: PHASE2F_EXPERIMENT_MODE=none|tag|paths|full node scripts/phase2f-invalidation-experiment.mjs
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const mode = (process.env.PHASE2F_EXPERIMENT_MODE || "full").trim().toLowerCase();
const marker = `p2f-inv-${mode}-${Date.now().toString(36).slice(-5)}`;
const steps = [];

function record(step, ok, detail = {}) {
  const row = { step, ok, at: new Date().toISOString(), ...detail };
  steps.push(row);
  console.log(JSON.stringify(row));
}

async function req(pathName, init = {}, timeoutMs = 45_000) {
  const headers = new Headers(init.headers || {});
  headers.set("cache-control", "no-cache");
  const t0 = performance.now();
  try {
    const res = await fetch(base + pathName, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      ...init,
      headers,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* html */
    }
    return {
      status: res.status,
      ms: Math.round(performance.now() - t0),
      location: res.headers.get("location"),
      cfRay: res.headers.get("cf-ray"),
      text,
      json,
      hung: false,
      err1101: /Error 1101|Worker threw|code had hung/i.test(text),
      useCacheSlow: /use cache.+took too long/i.test(text),
      markerInBody: text.includes(marker),
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      status: 0,
      ms: Math.round(performance.now() - t0),
      hung: /aborted|timeout|TimeoutError/i.test(msg),
      error: msg.slice(0, 160),
      err1101: false,
      useCacheSlow: false,
      markerInBody: false,
      text: "",
      json: null,
      location: null,
      cfRay: null,
    };
  }
}

const warm = await req("/admin/login", {}, 30_000);
record("warm_admin_login", warm.status === 200 || warm.status === 307, {
  status: warm.status,
  ms: warm.ms,
  cfRay: warm.cfRay,
  hung: warm.hung,
  err1101: warm.err1101,
});

const mutation = await req(
  "/api/preview/invalidation-experiment",
  {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode, marker }),
  },
  90_000,
);
record("mutation_api", Boolean(mutation.json?.ok), {
  status: mutation.status,
  ms: mutation.ms,
  cfRay: mutation.cfRay,
  hung: mutation.hung,
  err1101: mutation.err1101,
  writeMs: mutation.json?.writeMs ?? null,
  invalidationMs: mutation.json?.invalidationMs ?? null,
  wallMs: mutation.json?.wallMs ?? null,
  slug: mutation.json?.slug ?? null,
  category: mutation.json?.category ?? null,
  error: mutation.json?.error || mutation.error || null,
});

const slug = mutation.json?.slug || "nishat";
const category = mutation.json?.category || "shawls";

const followAdmin = await req("/admin/login", {}, 45_000);
record("follow_admin_login", followAdmin.status === 200 && !followAdmin.err1101 && !followAdmin.hung, {
  status: followAdmin.status,
  ms: followAdmin.ms,
  cfRay: followAdmin.cfRay,
  hung: followAdmin.hung,
  err1101: followAdmin.err1101,
});

const followShop = await req("/shop", {}, 60_000);
record("follow_shop", followShop.status === 200 && !followShop.err1101 && !followShop.hung, {
  status: followShop.status,
  ms: followShop.ms,
  cfRay: followShop.cfRay,
  hung: followShop.hung,
  err1101: followShop.err1101,
  useCacheSlow: followShop.useCacheSlow,
  markerInBody: followShop.markerInBody,
});

const followProduct = await req(`/products/${slug}`, {}, 60_000);
record("follow_product", followProduct.status === 200 && !followProduct.err1101 && !followProduct.hung, {
  status: followProduct.status,
  ms: followProduct.ms,
  cfRay: followProduct.cfRay,
  hung: followProduct.hung,
  err1101: followProduct.err1101,
  markerInBody: followProduct.markerInBody,
});

const followCollection = await req(`/collections/${category}`, {}, 60_000);
record("follow_collection", followCollection.status === 200 && !followCollection.err1101 && !followCollection.hung, {
  status: followCollection.status,
  ms: followCollection.ms,
  cfRay: followCollection.cfRay,
  hung: followCollection.hung,
  err1101: followCollection.err1101,
  markerInBody: followCollection.markerInBody,
});

const out = {
  mode,
  marker,
  worker: base,
  passed: steps.filter((s) => s.ok).length,
  failed: steps.filter((s) => !s.ok).length,
  steps,
};
writeFileSync(path.join(root, `docs/phase2f-inv-${mode}.json`), JSON.stringify(out, null, 2));
writeFileSync(path.join(root, "docs/phase2f-invalidation-experiment.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ mode, passed: out.passed, failed: out.failed, marker }));
