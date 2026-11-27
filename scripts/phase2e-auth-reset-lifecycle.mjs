import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const previewRoot = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const base = "https://kashmiriloom-preview.kashmiriloom.workers.dev";
function load(file, overwrite=false) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file,"utf8").split(/\r?\n/)) {
    const t=line.trim(); if(!t||t.startsWith("#")||!t.includes("=")) continue;
    const i=t.indexOf("="); const k=t.slice(0,i).trim(); let v=t.slice(i+1);
    if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'"))) v=v.slice(1,-1);
    if(overwrite||process.env[k]===undefined) process.env[k]=v;
  }
}
load(path.join(previewRoot,".dev.vars"));
load(path.join(previewRoot,".dev.vars.preview-db-user.tmp"), true);
process.env.PREVIEW_STAGING_GUARD="1";
process.env.APP_URL = "https://kashmiriloom-preview.kashmiriloom.workers.dev";

const results=[];
function record(name,ok,detail={}){ results.push({name,ok,...detail}); console.log(JSON.stringify({name,ok,...detail})); }

const jar=new Map();
function storeCookies(res){ for(const c of (res.headers.getSetCookie?.()||[])){ const [p]=c.split(";"); const i=p.indexOf("="); if(i>0) jar.set(p.slice(0,i),p.slice(i+1)); }}
function cookieHeader(){ return [...jar].map(([k,v])=>`${k}=${v}`).join("; "); }
async function req(pathName, init={}) {
  const headers=new Headers(init.headers||{});
  const c=cookieHeader(); if(c) headers.set("cookie",c);
  headers.set("origin",base); headers.set("referer", base+pathName);
  const res=await fetch(base+pathName,{redirect:"manual",signal:AbortSignal.timeout(60000),...init,headers});
  storeCookies(res);
  return {status:res.status, location:res.headers.get("location"), text:await res.text(), ms:0};
}
function forms(html){return [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map(m=>m[0]);}
function hidden(html){const f={}; for(const tag of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)){ const n=/name="([^"]+)"/i.exec(tag[0])?.[1]; const v=/value="([^"]*)"/i.exec(tag[0])?.[1]??""; if(n) f[n]=v.replace(/&quot;/g,'"');} return f;}
async function postForm(pagePath, picker, fields) {
  const page=await req(pagePath);
  const formHtml=forms(page.text).find(picker);
  if(!formHtml) return {ok:false, page};
  const h=hidden(formHtml); const fd=new FormData();
  for(const [k,v] of Object.entries(h)) if(k.startsWith("$ACTION")||k==="next"||k==="token") fd.set(k,v);
  for(const [k,v] of Object.entries(fields)) fd.set(k,String(v));
  return {ok:true, posted: await req(pagePath,{method:"POST",body:fd})};
}

const email=`phase2e.reset.${Date.now()}@example.com`;
const password=`Aa1!${randomBytes(9).toString("hex")}`;
const newPassword=`Bb2!${randomBytes(9).toString("hex")}`;

// Register + login via Worker
jar.clear();
const reg=await postForm("/register",(f)=>/name="email"/i.test(f)&&/name="name"/i.test(f),{name:"Reset User",email,password,next:"/account"});
record("register", [303,302,307].includes(reg.posted?.status), {status:reg.posted?.status,location:reg.posted?.location});

// Capture cookie name/token for logout destroy check
const cookieName=[...jar.keys()].find(k=>/session|customer/i.test(k)) || [...jar.keys()][0];
const tokenBeforeLogout=cookieName?jar.get(cookieName):null;
const account=await req("/account");
const logoutForm=forms(account.text).find(f=>/Sign out/i.test(f));
if(logoutForm){
  const h=hidden(logoutForm); const fd=new FormData();
  for(const [k,v] of Object.entries(h)) if(k.startsWith("$ACTION")) fd.set(k,v);
  const out=await req("/account",{method:"POST",body:fd});
  const after=await req("/account");
  const loggedOut=[302,303,307].includes(out.status)||/sign in|create an account/i.test(after.text.slice(0,800));
  // local hash check
  const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
  const { CustomerSession } = await import("@/lib/models/customer-session");
  const { hashSecret } = await import("@/lib/customers/tokens");
  await connectToDatabase();
  const still = tokenBeforeLogout ? await CustomerSession.findOne({ tokenHash: hashSecret(tokenBeforeLogout) }).lean() : null;
  await disconnectDatabase();
  record("logout_and_session_row_removed", Boolean(loggedOut && !still), {loggedOut, sessionRowGone: !still, cookieName});
} else {
  record("logout_and_session_row_removed", false, {error:"no form"});
}

// Login again then reset via capturing mailer locally (staging DB) + Worker consume
jar.clear();
await postForm("/login",(f)=>/name="email"/i.test(f)&&/name="password"/i.test(f)&&!/Google/i.test(f),{email,password,next:"/account"});
const sessionCookie= [...jar.entries()].find(([k])=>/session|customer/i.test(k));
const oldSessionToken=sessionCookie?.[1]||null;

let capturedUrl=null;
const { requestPasswordReset, resetCustomerPassword } = await import("@/lib/customers/accounts");
const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
await connectToDatabase();
const resetReq = await requestPasswordReset(email, {
  ip: "phase2e-local",
  appUrl: process.env.APP_URL,
  mailer: { async sendPasswordReset(msg){ capturedUrl=msg.resetUrl; } },
});
record("local_reset_request", /on its way|account exists/i.test(resetReq.message), {captured:Boolean(capturedUrl), previewInUrl: /kashmiriloom-preview/.test(capturedUrl||"")});
const rawToken = capturedUrl ? new URL(capturedUrl).searchParams.get("token") : null;
record("reset_token_captured", Boolean(rawToken && /^[A-Za-z0-9_-]{43}$/.test(rawToken)), {len: rawToken?.length||0});

// Consume via Worker form
jar.clear();
const resetPagePath = `/reset-password?token=${encodeURIComponent(rawToken||"")}`;
const page=await req(resetPagePath);
const formHtml=forms(page.text).find(f=>/name="password"/i.test(f));
const h=hidden(formHtml||"");
const fd=new FormData();
for(const [k,v] of Object.entries(h)) if(k.startsWith("$ACTION")||k==="token") fd.set(k,v);
fd.set("token", rawToken||"");
fd.set("password", newPassword);
const consumed=await req("/reset-password",{method:"POST",body:fd});
record("worker_reset_consume", [302,303,307].includes(consumed.status)&&/login/i.test(consumed.location||""), {status:consumed.status,location:consumed.location,snippet:(consumed.text||"").replace(/\s+/g," ").slice(0,160)});

// Reuse
const fd2=new FormData();
for(const [k,v] of Object.entries(h)) if(k.startsWith("$ACTION")||k==="token") fd2.set(k,v);
fd2.set("token", rawToken||"");
fd2.set("password", `Cc3!${randomBytes(8).toString("hex")}`);
const reuse=await req("/reset-password",{method:"POST",body:fd2});
const reuseText=reuse.text||"";
record("worker_reset_reuse_rejected", ![302,303,307].includes(reuse.status) || /invalid or has expired|could not be reset/i.test(reuseText), {status:reuse.status,snippet:reuseText.replace(/\s+/g," ").slice(0,160)});

// Sessions invalidated
await connectToDatabase();
const { Customer } = await import("@/lib/models/customer");
const { CustomerSession } = await import("@/lib/models/customer-session");
const { hashSecret } = await import("@/lib/customers/tokens");
const customer=await Customer.findOne({email: email.toLowerCase()}).lean();
const active=await CustomerSession.countDocuments({customerId:customer?._id, expiresAt:{$gt:new Date()}});
const oldStill = oldSessionToken ? await CustomerSession.findOne({tokenHash: hashSecret(oldSessionToken)}).lean() : null;
record("sessions_invalidated_after_reset", active===0 && !oldStill && (customer?.sessionVersion??0)>=1, {active, sessionVersion:customer?.sessionVersion, oldStill:Boolean(oldStill)});

// Expired token via local create then worker
const { createSecretToken, hashSecret: hs } = await import("@/lib/customers/tokens");
const { PasswordReset } = await import("@/lib/models/password-reset");
const expiredToken=createSecretToken();
await PasswordReset.create({ tokenHash: hs(expiredToken), customerId: customer._id, expiresAt: new Date(Date.now()-60000) });
await disconnectDatabase();
const pageE=await req("/reset-password");
const formE=forms(pageE.text).find(f=>/name="password"/i.test(f));
const hE=hidden(formE||"");
const fdE=new FormData();
for(const [k,v] of Object.entries(hE)) if(k.startsWith("$ACTION")||k==="token") fdE.set(k,v);
fdE.set("token", expiredToken);
fdE.set("password", `Dd4!${randomBytes(8).toString("hex")}`);
const expired=await req("/reset-password",{method:"POST",body:fdE});
record("worker_reset_expired_rejected", ![302,303,307].includes(expired.status) || /invalid or has expired/i.test(expired.text||""), {status:expired.status,snippet:(expired.text||"").replace(/\s+/g," ").slice(0,160)});

// Password login checks on Worker
jar.clear();
const oldLogin=await postForm("/login",(f)=>/name="email"/i.test(f)&&/name="password"/i.test(f)&&!/Google/i.test(f),{email,password,next:"/account"});
record("old_password_rejected", /email or password is not correct/i.test(oldLogin.posted?.text||""), {status:oldLogin.posted?.status});
jar.clear();
const newLogin=await postForm("/login",(f)=>/name="email"/i.test(f)&&/name="password"/i.test(f)&&!/Google/i.test(f),{email,password:newPassword,next:"/account"});
record("new_password_login_ok", [302,303,307].includes(newLogin.posted?.status)&&/account/i.test(newLogin.posted?.location||""), {status:newLogin.posted?.status,location:newLogin.posted?.location});

// Resend delivery probe: request via Worker again and check token persistence + optional API
jar.clear();
const forgot=await postForm("/forgot-password",(f)=>/name="email"/i.test(f),{email});
record("worker_forgot_public_message", /on its way|account exists/i.test(forgot.posted?.text||""), {status:forgot.posted?.status});
await connectToDatabase();
const resets=await PasswordReset.countDocuments({customerId:customer._id, usedAt:{$exists:false}, expiresAt:{$gt:new Date()}});
await disconnectDatabase();
record("worker_forgot_token_persisted_implies_resend_ok", resets>=1, {resets});

writeFileSync(path.join(root,"docs","phase2e-auth-reset-lifecycle.json"), JSON.stringify({passed:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length,results},null,2));
console.log(JSON.stringify({passed:results.filter(r=>r.ok).length,failed:results.filter(r=>!r.ok).length},null,2));
process.exit(results.some(r=>!r.ok)?1:0);
