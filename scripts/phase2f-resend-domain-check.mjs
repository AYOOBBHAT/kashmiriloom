import { existsSync, readFileSync, writeFileSync } from "fs";
function load(f){ if(!existsSync(f))return; for(const line of readFileSync(f,"utf8").split(/\r?\n/)){ const t=line.trim(); if(!t||t.startsWith("#")||!t.includes("="))continue; const i=t.indexOf("="); let v=t.slice(i+1); if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1); process.env[t.slice(0,i).trim()]??=v; }}
load("C:/Users/AYOOB/kashmiriloom-cf-preview/.dev.vars");
const from=process.env.EMAIL_FROM||"";
const m=/<([^>]+)>/.exec(from);
const addr=m?m[1]:from;
const at=addr.indexOf("@");
const key=process.env.RESEND_API_KEY||"";
const r=await fetch("https://api.resend.com/domains",{headers:{Authorization:"Bearer "+key}});
const j=await r.json().catch(()=>({}));
const out={fromConfigured:Boolean(from),domain:at>0?addr.slice(at+1):null,resendKeyOk:key.startsWith("re_"),domainsStatus:r.status,domains:(j.data||[]).map(d=>({name:d.name,status:d.status}))};
writeFileSync("docs/phase2f-resend-domain.json", JSON.stringify(out,null,2));
console.log(JSON.stringify(out));
