import { readFileSync, writeFileSync } from "node:fs";

const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
const admin = JSON.parse(readFileSync("C:/Users/AYOOB/kashmiriloom-cf-preview/.preview-admin.local.json", "utf8"));
const jar = new Map();

function store(res) {
  for (const c of res.headers.getSetCookie?.() || []) {
    const [p] = c.split(";");
    const i = p.indexOf("=");
    if (i > 0) {
      const n = p.slice(0, i);
      const v = p.slice(i + 1);
      if (v === "" || /Max-Age=0/i.test(c)) jar.delete(n);
      else jar.set(n, v);
    }
  }
}

async function req(path, init = {}) {
  const headers = new Headers(init.headers || {});
  const c = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  if (c) headers.set("cookie", c);
  headers.set("origin", base);
  headers.set("referer", base + path);
  const res = await fetch(base + path, { redirect: "manual", ...init, headers });
  store(res);
  const text = await res.text();
  return { status: res.status, text, location: res.headers.get("location") };
}

const loginPage = await req("/admin/login");
const forms = [...loginPage.text.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
const form = forms.find((f) => /name="email"/i.test(f));
const fd = new FormData();
for (const tag of (form || "").matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
  const n = /name="([^"]+)"/i.exec(tag[0])?.[1];
  const v = /value="([^"]*)"/i.exec(tag[0])?.[1] ?? "";
  if (n?.startsWith("$ACTION")) fd.set(n, v);
}
fd.set("email", admin.email);
fd.set("password", admin.password);
const login = await req("/admin/login", { method: "POST", body: fd });
const edit = await req("/admin/products/6ad84e7cd6e0594cb5ded5df/edit");
writeFileSync("docs/phase2f-edit-page-sample.html", edit.text);
console.log(
  JSON.stringify({
    login: login.status,
    loc: login.location,
    cookies: [...jar.keys()],
    edit: edit.status,
    len: edit.text.length,
    forms: (edit.text.match(/<form/gi) || []).length,
    name: /name="name"/.test(edit.text),
    action: /\$ACTION/.test(edit.text),
    short: /shortDescription/.test(edit.text),
    snippet: edit.text.replace(/\s+/g, " ").slice(0, 350),
  }),
);
