import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";

async function check(slug) {
  const t0 = Date.now();
  try {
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
      hasPrice: />Price</.test(text) || /"children":"Price"/.test(text),
      contentLen: text.length,
      genericTitle: /^Shawl ·/.test(title || ""),
      // Fallback string appears in RSC even when resolved; treat as incomplete only with generic title + no price
      incompleteShell: /^Shawl ·/.test(title || "") && !(/>Price</.test(text) || /"children":"Price"/.test(text)),
    };
  } catch (e) {
    return {
      slug,
      ms: Date.now() - t0,
      status: 0,
      error: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160),
    };
  }
}

const sample = ["nishat", "dal-garden", "chinar", "zabarwan", "gulab", "sheen"];
const dynamic = ["kalamkari-1-19", "kani-1-18", "kani-1-20", "sozni-shawls-1-11"];
const out = { sample: [], dynamic: [], repeats: [] };
for (const s of sample) out.sample.push(await check(s));
for (const s of dynamic) out.dynamic.push(await check(s));
// Second pass on borderline slugs
for (const s of ["chinar", "sozni-shawls-1-11", "nishat", "kalamkari-1-19"]) {
  out.repeats.push(await check(s));
}
out.summary = {
  sampleIncomplete: out.sample.filter((r) => r.incompleteShell || (!r.hasPrice && r.status === 200)).map((r) => r.slug),
  dynamicComplete: out.dynamic.filter((r) => r.hasPrice && !r.genericTitle).map((r) => r.slug),
  dynamicIncomplete: out.dynamic.filter((r) => !r.hasPrice).map((r) => r.slug),
};
writeFileSync(path.join(root, "docs/phase3-1-product-sample-vs-dynamic.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
