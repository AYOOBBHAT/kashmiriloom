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
async function req(path, init = {}) {
  const h = new Headers(init.headers || {});
  const c = [...jar].map(([k, v]) => k + "=" + v).join("; ");
  if (c) h.set("cookie", c);
  h.set("origin", base);
  h.set("referer", base + path);
  const r = await fetch(base + path, { redirect: "manual", ...init, headers: h });
  store(r);
  const text = await r.text();
  return { status: r.status, text, loc: r.headers.get("location"), len: text.length };
}

const login = await req("/admin/login");
const form = (login.text.match(/<form[\s\S]*?<\/form>/i) || [])[0] || "";
const fd = new FormData();
for (const m of form.matchAll(/name="(\$ACTION[^"]*)"[^>]*value="([^"]*)"/gi)) {
  fd.set(m[1], m[2].replace(/&quot;/g, '"'));
}
for (const m of form.matchAll(/name="(\$ACTION[^"]*)"/gi)) {
  if (![...fd.keys()].includes(m[1])) {
    const v = new RegExp(`name="${m[1].replace(/\$/g, "\\$")}"[^>]*value="([^"]*)"`, "i").exec(form)?.[1];
    if (v) fd.set(m[1], v.replace(/&quot;/g, '"'));
  }
}
fd.set("email", admin.email);
fd.set("password", admin.password);
const posted = await req("/admin/login", { method: "POST", body: fd });
const dash = await req("/admin");
const edit = await req("/admin/products/6ad84e7cd6e0594cb5ded5df/edit");
const saveForms = [...edit.text.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
const productForm = saveForms.find((f) => /name="name"|name="slug"/i.test(f)) || saveForms[0] || "";
const actionNames = [...productForm.matchAll(/name="(\$ACTION[^"]*)"/gi)].map((m) => m[1]);
const actionVals = [...productForm.matchAll(/name="(\$ACTION[^"]*)"[^>]*value="([^"]*)"/gi)].map((m) => ({
  name: m[1],
  valLen: m[2].length,
  valPrefix: m[2].slice(0, 32),
}));
const nextActionMeta = [...edit.text.matchAll(/\$ACTION_REF_[a-z0-9]+|\$ACTION_ID_[a-f0-9]+/gi)].slice(0, 20);
const out = {
  loginStatus: posted.status,
  loginLoc: posted.loc,
  dashStatus: dash.status,
  editStatus: edit.status,
  editLen: edit.len,
  formCount: saveForms.length,
  actionNames,
  actionVals,
  nextActionMeta,
  method: /method="([^"]+)"/i.exec(productForm)?.[1] || null,
  actionAttr: /action="([^"]*)"/i.exec(productForm)?.[1] || null,
  sampleHidden: [...productForm.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)].slice(0, 12).map((m) => m[0].slice(0, 180)),
};
writeFileSync("docs/phase2f-form-debug.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
