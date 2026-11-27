import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";

async function probe(slug) {
  const t0 = Date.now();
  const res = await fetch(`${base}/products/${slug}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  const title = (text.match(/<title>([^<]*)/) || [])[1] || null;
  return {
    slug,
    ms: Date.now() - t0,
    status: res.status,
    title,
    hasPrice: />Price</.test(text) || text.includes('"children":"Price"'),
    loadingStuck: /Loading this shawl/i.test(text) && !(/>Price</.test(text) || text.includes('"children":"Price"')),
    notFoundCopy: /That page is not in this edit/i.test(text),
    contentLen: text.length,
  };
}

const out = {
  active: await Promise.all(["nishat", "dal-garden"].map(probe)),
  archivedInactive: await Promise.all(["chinar", "zabarwan", "gulab", "sheen"].map(probe)),
  neverExisted: await probe("no-such-shawl-zzzz"),
};
writeFileSync(path.join(root, "docs/phase3-1-product-missing-probe.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
