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
  for (const tag of html.matchAll(/<input\b[^>]*>/gi)) {
    const n = /name="([^"]+)"/i.exec(tag[0])?.[1];
    if (!n) continue;
    const v = /value="([^"]*)"/i.exec(tag[0])?.[1] ?? "";
    if (n.startsWith("$ACTION") || /type="hidden"/i.test(tag[0])) fields[n] = decode(v);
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
  return { status: r.status, text: await r.text(), loc: r.headers.get("location"), setCookie: r.headers.getSetCookie?.() || [] };
}

const loginPage = await req("/admin/login");
const loginForm = [...loginPage.text.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]).find((f) => /name="email"/i.test(f));
const fd = new FormData();
for (const [k, v] of Object.entries(hidden(loginForm || ""))) if (k.startsWith("$ACTION")) fd.set(k, v);
fd.set("email", admin.email);
fd.set("password", admin.password);
const login = await req("/admin/login", { method: "POST", body: fd });
const dash = await req("/admin");
const edit = await req("/admin/products/6ad84e7cd6e0594cb5ded5df/edit");
writeFileSync("docs/phase2f-edit-page.html", edit.text);
const forms = [...edit.text.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
const lower = edit.text.toLowerCase();
console.log(
  JSON.stringify(
    {
      cookies: [...jar.keys()],
      login: { status: login.status, loc: login.loc },
      dash: { status: dash.status, loc: dash.loc, title: (dash.text.match(/<title[^>]*>([^<]*)/i) || [,""])[1] },
      edit: {
        status: edit.status,
        loc: edit.loc,
        len: edit.text.length,
        forms: forms.length,
        hasFormLiteral: lower.includes("<form"),
        hasNameField: /name="name"/i.test(edit.text),
        hasShort: /shortDescription/i.test(edit.text),
        hasActionRef: /\$ACTION/i.test(edit.text),
        suspense: /Loading the shawl/i.test(edit.text),
        snippetAroundForm: (() => {
          const i = lower.indexOf("<form");
          return i >= 0 ? edit.text.slice(i, i + 400) : edit.text.slice(0, 400);
        })(),
      },
    },
    null,
    2,
  ),
);
