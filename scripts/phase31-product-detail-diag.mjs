/**
 * Read-only diagnosis of product-detail Suspense hang on preview Worker.
 * Does not mutate data or deploy.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";

async function probe(pathname, { cache = "no-store", timeoutMs = 45_000 } = {}) {
  const t0 = performance.now();
  try {
    const res = await fetch(base + pathname, {
      cache,
      headers: cache === "no-store" ? { "cache-control": "no-cache", pragma: "no-cache" } : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    const ms = Math.round(performance.now() - t0);
    const title = (text.match(/<title>([^<]*)/) || [])[1] || null;
    return {
      path: pathname,
      cache,
      status: res.status,
      ms,
      title,
      loadingFallback: /Loading this shawl/i.test(text),
      hasPriceSection: />Price</.test(text) || /"children":"Price"/.test(text),
      hasNishatName: /Nishat Kani Shawl/i.test(text),
      hasSkuHint: /KL-SAMPLE-NISHAT|SKU/i.test(text),
      err1101: /Error 1101|Worker exceeded|code had hung/i.test(text),
      notFoundShell: /That page is not in this edit/i.test(text),
      opennext: res.headers.get("x-opennext"),
      cacheControl: res.headers.get("cache-control"),
      cfCache: res.headers.get("cf-cache-status"),
      contentLen: text.length,
    };
  } catch (e) {
    return {
      path: pathname,
      cache,
      status: 0,
      ms: Math.round(performance.now() - t0),
      error: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160),
    };
  }
}

const shop = await probe("/shop");
const collection = await probe("/collections/kani");

// Find a few product hrefs from shop HTML
const shopHtml = await fetch(base + "/shop", { cache: "no-store" }).then((r) => r.text());
const slugs = [...shopHtml.matchAll(/href="\/products\/([a-z0-9-]+)"/g)].map((m) => m[1]);
const unique = [...new Set(slugs)].slice(0, 6);

const products = [];
for (const slug of unique) {
  products.push(await probe(`/products/${slug}`));
  products.push(await probe(`/products/${slug}`, { cache: "force-cache" }));
}

// Longer wait on nishat specifically
const nishatLong = await probe("/products/nishat", { timeoutMs: 90_000 });

const out = {
  workerHint: "3778c14b-550b-4d9a-80e9-9c258293189b",
  shop: {
    status: shop.status,
    ms: shop.ms,
    nishatListed: shop.hasNishatName,
    loadingFallback: shop.loadingFallback,
  },
  collection: {
    status: collection.status,
    ms: collection.ms,
    nishatListed: collection.hasNishatName,
    loadingFallback: collection.loadingFallback,
  },
  productSlugsSampled: unique,
  products,
  nishatLong,
};
writeFileSync(path.join(root, "docs/phase3-1-product-detail-diag.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
