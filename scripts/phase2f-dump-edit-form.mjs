import { readFileSync, writeFileSync } from "node:fs";

const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const previewRoot = "C:/Users/AYOOB/kashmiriloom-cf-preview";
const admin = JSON.parse(readFileSync(previewRoot + "/.preview-admin.local.json", "utf8"));
const jar = new Map();
function store(res) {
  for (const c of res.headers.getSetCookie?.() || []) {
    const [p] = c.split(";");
    const i = p.indexOf("=");
    if (i > 0) {
      const n = p.slice(0, i);
      const v = p.slice(i + 1);
      if (!v || /Max-Age=0/i.test(c)) jar.delete(n);
      else jar.set(n, v);
    }
  }
}
function decode(v) {
  return v.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}
function hidden(html) {
  const fields = {};
  for (const tag of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
    const n = /name="([^"]+)"/i.exec(tag[0])?.[1];
    const v = /value="([^"]*)"/i.exec(tag[0])?.[1] ?? "";
    if (n) fields[n] = decode(v);
  }
  // also capture $ACTION without relying on type=hidden attribute order
  for (const tag of html.matchAll(/<input\b[^>]*name="(\$ACTION[^"]*)"[^>]*>/gi)) {
    const n = /name="([^"]+)"/i.exec(tag[0])?.[1];
    const v = /value="([^"]*)"/i.exec(tag[0])?.[1] ?? "";
    if (n) fields[n] = decode(v);
  }
  return fields;
}
async function req(path, init = {}) {
  const h = new Headers(init.headers || {});
  const c = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  if (c) h.set("cookie", c);
  h.set("origin", base);
  h.set("referer", base + path);
  const r = await fetch(base + path, { redirect: "manual", ...init, headers: h });
  store(r);
  return { status: r.status, text: await r.text(), loc: r.headers.get("location") };
}

const loginPage = await req("/admin/login");
const loginForm = [...loginPage.text.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]).find((f) => /name="email"/i.test(f));
const fd = new FormData();
for (const [k, v] of Object.entries(hidden(loginForm || ""))) if (k.startsWith("$ACTION")) fd.set(k, v);
fd.set("email", admin.email);
fd.set("password", admin.password);
const login = await req("/admin/login", { method: "POST", body: fd });
const edit = await req("/admin/products/6ad84e7cd6e0594cb5ded5df/edit");
const forms = [...edit.text.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
const productForm = forms.find((f) => /name="name"|name="slug"/i.test(f)) || forms[0] || "";
const fields = hidden(productForm);
const actionKeys = Object.keys(fields).filter((k) => k.startsWith("$ACTION"));
// Search RSC payload for action ids
const actionIdHits = [...edit.text.matchAll(/\$ACTION_ID_[a-f0-9]+/g)].slice(0, 30);
const boundHits = [...edit.text.matchAll(/"id"\s*:\s*"([a-f0-9]{40,})"/g)].slice(0, 10);
const nextActionHeaderCandidates = [...edit.text.matchAll(/[a-f0-9]{40,}/g)].slice(0, 15).map((m) => m[0]);

writeFileSync(
  "docs/phase2f-edit-form-dump.txt",
  [
    `login=${login.status} ${login.loc}`,
    `edit=${edit.status} len=${edit.text.length}`,
    `forms=${forms.length}`,
    `actionKeys=${JSON.stringify(actionKeys)}`,
    `actionFields=${JSON.stringify(Object.fromEntries(actionKeys.map((k) => [k, String(fields[k]).slice(0, 40)])))}`,
    `actionIdHits=${JSON.stringify(actionIdHits)}`,
    `formHead=${productForm.slice(0, 1500)}`,
  ].join("\n\n"),
);

// Try posting with Next-Action header using first long hex id from page scripts
const body = new FormData();
for (const [k, v] of Object.entries(fields)) if (k.startsWith("$ACTION")) body.set(k, v);
body.set("name", "Nishat Kani Shawl");
body.set("slug", "nishat");
body.set("shortDescription", "probe");
body.set("status", "active");
body.set("stockQuantity", "2");
body.set("priceRupees", "86000");
body.set("category", "kani");
const plain = await req("/admin/products/6ad84e7cd6e0594cb5ded5df/edit", { method: "POST", body });

// Alternative: multipart with next-action from bound action in flight data
let alt = null;
const m = /\$ACTION_ID_([a-f0-9]+)/.exec(edit.text);
if (m) {
  const body2 = new FormData();
  body2.set("1_name", "Nishat Kani Shawl");
  const h = { "Next-Action": m[1] };
  alt = await req("/admin/products/6ad84e7cd6e0594cb5ded5df/edit", { method: "POST", body: body2, headers: h });
}

console.log(
  JSON.stringify(
    {
      login: { status: login.status, loc: login.loc },
      editStatus: edit.status,
      actionKeys,
      plainPost: { status: plain.status, loc: plain.loc, snip: plain.text.slice(0, 120) },
      altPost: alt ? { status: alt.status, loc: alt.loc, snip: alt.text.slice(0, 120) } : null,
      actionIdHits: actionIdHits.slice(0, 5),
      boundHits,
      nextActionHeaderCandidates: nextActionHeaderCandidates.slice(0, 5),
    },
    null,
    2,
  ),
);
