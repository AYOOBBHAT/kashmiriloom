const base = process.argv[2] ?? "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const paths = [
  "/",
  "/shop",
  "/collections/machine-embroidery",
  "/products/nishat",
  "/checkout",
  "/login",
  "/admin/login",
  "/account",
];

const out = [];
for (const path of paths) {
  const started = performance.now();
  try {
    const res = await fetch(base + path, { redirect: "manual" });
    const text = await res.text();
    const headers = {};
    for (const name of [
      "content-type",
      "cache-control",
      "x-nextjs-postponed",
      "x-nextjs-cache",
      "x-nextjs-prerender",
      "x-opennext",
      "cf-ray",
      "location",
    ]) {
      const value = res.headers.get(name);
      if (value) headers[name] = value;
    }
    out.push({
      path,
      status: res.status,
      ms: Math.round(performance.now() - started),
      bytes: text.length,
      headers,
      hasSuspenseFallback: /Loading\.\.\.|Connection closed/.test(text),
      hasRC: text.includes("$RC") || text.includes("$RS"),
      hasFlight: /self\.__next_f\.push/.test(text),
      cloudinaryImages: (text.match(/res\.cloudinary\.com/g) ?? []).length,
      title: (text.match(/<title[^>]*>([^<]*)</)?.[1] ?? "").slice(0, 80),
    });
  } catch (error) {
    out.push({ path, error: error instanceof Error ? error.message : String(error) });
  }
}

const hook = await fetch(base + "/api/razorpay/webhook", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-razorpay-signature": "00",
    "x-razorpay-event-id": "evt_test",
  },
  body: "{}",
});
out.push({
  path: "POST /api/razorpay/webhook",
  status: hook.status,
  bytes: (await hook.arrayBuffer()).byteLength,
});

console.log(JSON.stringify(out, null, 2));
