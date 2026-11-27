import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const expected = {
  nishat: "Nishat Kani Shawl",
  "dal-garden": "Dal Garden Sozni",
  chinar: "Chinar Wrap",
  zabarwan: "Zabarwan Paisley",
  gulab: "Gulab Sozni Stole",
  sheen: "Sheen Everyday Shawl",
};

async function probe(slug, name) {
  const t0 = Date.now();
  const res = await fetch(`${base}/products/${slug}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  const title = (text.match(/<title>([^<]*)/) || [])[1] || "";
  const hasPrice = />Price</.test(text) || text.includes('"children":"Price"');
  return {
    slug,
    status: res.status,
    ms: Date.now() - t0,
    title,
    hasPrice,
    titleOk: title.includes(name),
    loadingOnly: /Loading this shawl/i.test(text) && !hasPrice && /^Shawl ·/.test(title),
    hasImg: /<img\b/i.test(text) || /shawl-|cloudinary|images\//i.test(text),
    err1101: /Error 1101|code had hung/i.test(text),
    contentLen: text.length,
  };
}

const productResults = [];
for (const [slug, name] of Object.entries(expected)) {
  let ok = false;
  let last = null;
  for (let a = 1; a <= 4; a++) {
    try {
      last = { ...(await probe(slug, name)), attempt: a };
      console.log(JSON.stringify(last));
      if (last.hasPrice && last.titleOk && !last.loadingOnly && !last.err1101) {
        ok = true;
        break;
      }
    } catch (e) {
      last = { slug, attempt: a, error: String(e).slice(0, 160) };
      console.log(JSON.stringify(last));
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  productResults.push({ slug, ok, last });
}

const extras = [];
for (const slug of ["kalamkari-1-19", "kani-1-18"]) {
  const row = await probe(slug, "");
  const ok = row.status === 200 && row.hasPrice && !/^Shawl ·/.test(row.title);
  extras.push({ slug, ok, ...row });
  console.log(JSON.stringify({ type: "dynamic", slug, ok, title: row.title, hasPrice: row.hasPrice }));
}

const shopRes = await fetch(`${base}/shop`, { cache: "no-store", signal: AbortSignal.timeout(90_000) });
const shopText = await shopRes.text();
const shop = {
  status: shopRes.status,
  ok: shopRes.status === 200 && Object.values(expected).every((n) => shopText.includes(n)),
  missing: Object.values(expected).filter((n) => !shopText.includes(n)),
};
console.log(JSON.stringify({ type: "shop", ...shop }));

const colRes = await fetch(`${base}/collections/kani`, { cache: "no-store", signal: AbortSignal.timeout(90_000) });
const colText = await colRes.text();
const collection = {
  status: colRes.status,
  ok: colRes.status === 200 && colText.includes("Nishat Kani Shawl"),
};
console.log(JSON.stringify({ type: "collection", ...collection }));

const out = {
  workerVersion: "2ca585b1-20e9-414e-9c5c-bd5554338a25",
  products: productResults,
  extras,
  shop,
  collection,
  passedProducts: productResults.filter((p) => p.ok).length,
};
writeFileSync(path.join(root, "docs/phase3-1-probe-six-now.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ passedProducts: out.passedProducts, shop: shop.ok, collection: collection.ok }));
process.exit(out.passedProducts === 6 && shop.ok && collection.ok ? 0 : 1);
