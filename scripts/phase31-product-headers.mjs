import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";

async function headersFor(slug) {
  const res = await fetch(`${base}/products/${slug}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  const title = (text.match(/<title>([^<]*)/) || [])[1] || null;
  return {
    slug,
    status: res.status,
    title,
    hasPrice: />Price</.test(text) || text.includes('"children":"Price"'),
    headers: {
      "x-opennext": res.headers.get("x-opennext"),
      "x-nextjs-postponed": res.headers.get("x-nextjs-postponed"),
      "x-matched-path": res.headers.get("x-matched-path"),
      "x-nextjs-cache": res.headers.get("x-nextjs-cache"),
      "cache-control": res.headers.get("cache-control"),
    },
  };
}

const out = {
  nishat: await headersFor("nishat"),
  kalamkari: await headersFor("kalamkari-1-19"),
};
writeFileSync(path.join(root, "docs/phase3-1-product-headers.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
