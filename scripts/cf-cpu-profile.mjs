/**
 * Controlled CPU / latency profile against the preview Worker.
 * Staging/preview URL only. No production writes. No live payments.
 */
const base = process.argv[2] ?? "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function one(path, init) {
  const started = performance.now();
  const timeoutMs = Number(process.env.CPU_PROFILE_TIMEOUT_MS ?? 35_000);
  try {
    const res = await fetch(base + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      ...init,
    });
    const buf = await res.arrayBuffer();
    const text = new TextDecoder().decode(buf);
    return {
      path: init?.method ? `${init.method} ${path}` : path,
      status: res.status,
      ms: Math.round(performance.now() - started),
      bytes: buf.byteLength,
      postponed: res.headers.get("x-nextjs-postponed"),
      cache: res.headers.get("x-nextjs-cache"),
      ray: res.headers.get("cf-ray"),
      limit: /resource limits/i.test(text),
      okHtml: res.headers.get("content-type")?.includes("text/html") && res.status < 500,
    };
  } catch (error) {
    return {
      path,
      error: error instanceof Error ? error.name || error.message : String(error),
      ms: Math.round(performance.now() - started),
    };
  }
}

const routes = [
  "/",
  "/shop",
  "/collections/machine-embroidery",
  "/products/kalamkari-1-19",
  "/login",
  "/register",
  "/admin/login",
  "/checkout",
  "/about",
];

console.log(JSON.stringify({ phase: "cooldown", ms: 12000 }));
await sleep(12000);

const cold = [];
for (const path of routes) {
  cold.push(await one(path));
  await sleep(3500);
}

console.log(JSON.stringify({ phase: "cold-sequential", results: cold }, null, 2));

await sleep(8000);
const warm = [];
for (const path of routes) {
  warm.push(await one(path));
  await sleep(1500);
}
console.log(JSON.stringify({ phase: "warm-sequential", results: warm }, null, 2));

await sleep(10000);
const concurrentPatterns = [
  { name: "burst-4-catalogue", paths: ["/", "/shop", "/products/kalamkari-1-19", "/collections/machine-embroidery"] },
  { name: "burst-4-auth-shells", paths: ["/login", "/register", "/admin/login", "/checkout"] },
  { name: "burst-6-mixed", paths: ["/", "/shop", "/login", "/products/kalamkari-1-19", "/about", "/collections/machine-embroidery"] },
];

const concurrent = [];
for (const pattern of concurrentPatterns) {
  await sleep(8000);
  const started = performance.now();
  const results = await Promise.all(pattern.paths.map((p) => one(p)));
  concurrent.push({
    name: pattern.name,
    wallMs: Math.round(performance.now() - started),
    results,
    failures: results.filter((r) => r.status >= 500 || r.limit || r.error).length,
  });
}
console.log(JSON.stringify({ phase: "concurrent", results: concurrent }, null, 2));

function summarize(rows) {
  const ok = rows.filter((r) => r.status && r.status < 500 && !r.limit);
  const fail = rows.filter((r) => !r.status || r.status >= 500 || r.limit || r.error);
  const byPath = {};
  for (const r of rows) {
    byPath[r.path] ??= { samples: 0, fail: 0, ms: [] };
    byPath[r.path].samples += 1;
    byPath[r.path].ms.push(r.ms ?? 0);
    if (!r.status || r.status >= 500 || r.limit || r.error) byPath[r.path].fail += 1;
  }
  const ranked = Object.entries(byPath)
    .map(([path, v]) => ({
      path,
      samples: v.samples,
      fail: v.fail,
      p50: [...v.ms].sort((a, b) => a - b)[Math.floor(v.ms.length / 2)],
      max: Math.max(...v.ms),
    }))
    .sort((a, b) => b.max - a.max || b.fail - a.fail);
  return { ok: ok.length, fail: fail.length, ranked };
}

const all = [
  ...cold,
  ...warm,
  ...concurrent.flatMap((c) => c.results),
];
console.log(JSON.stringify({ phase: "summary", ...summarize(all) }, null, 2));
