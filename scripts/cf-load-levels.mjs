/**
 * Controlled concurrency load against preview catalogue routes.
 * Levels: 1, 2, 4, 8. Reports success/fail, status, wall ms. CPU comes from wrangler tail separately.
 */
const base = process.argv[2] ?? "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const timeoutMs = Number(process.env.LOAD_TIMEOUT_MS ?? 35_000);
const levels = (process.env.LOAD_LEVELS ?? "1,2,4,8")
  .split(",")
  .map((v) => Number(v.trim()))
  .filter((n) => Number.isFinite(n) && n > 0);
const routes = (process.env.LOAD_ROUTES ?? "/,/shop,/products/kalamkari-1-19,/collections/machine-embroidery")
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function one(path) {
  const started = performance.now();
  try {
    const res = await fetch(base + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.arrayBuffer();
    return {
      path,
      status: res.status,
      ms: Math.round(performance.now() - started),
      cache: res.headers.get("x-nextjs-cache"),
      postponed: res.headers.get("x-nextjs-postponed"),
      ok: res.status > 0 && res.status < 500,
    };
  } catch (error) {
    return {
      path,
      error: error instanceof Error ? error.name : String(error),
      ms: Math.round(performance.now() - started),
      ok: false,
    };
  }
}

console.log(JSON.stringify({ phase: "warmup-gap", ms: 8000 }));
await sleep(8000);

const report = [];
for (const concurrency of levels) {
  await sleep(5000);
  const paths = Array.from({ length: concurrency }, (_, i) => routes[i % routes.length]);
  const wallStarted = performance.now();
  const results = await Promise.all(paths.map((path) => one(path)));
  const wallMs = Math.round(performance.now() - wallStarted);
  const ok = results.filter((r) => r.ok).length;
  const fail = results.length - ok;
  const entry = {
    concurrency,
    wallMs,
    ok,
    fail,
    results,
  };
  report.push(entry);
  console.log(JSON.stringify({ phase: "level", ...entry }, null, 2));
}

console.log(JSON.stringify({ phase: "summary", base, levels: report.map((r) => ({
  concurrency: r.concurrency,
  wallMs: r.wallMs,
  ok: r.ok,
  fail: r.fail,
  p50: [...r.results.map((x) => x.ms)].sort((a, b) => a - b)[Math.floor(r.results.length / 2)],
  maxMs: Math.max(...r.results.map((x) => x.ms)),
})) }, null, 2));
