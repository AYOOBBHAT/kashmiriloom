import { existsSync, readFileSync } from "node:fs";

function shape(file) {
  if (!existsSync(file)) return { file, exists: false };
  const env = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[t.slice(0, i).trim()] = v;
  }
  const keys = [
    "RAZORPAY_MODE",
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
    "EMAIL_FROM",
    "APP_URL",
    "RESEND_API_KEY",
  ];
  const out = { file, exists: true };
  for (const k of keys) {
    const v = env[k];
    if (!v) {
      out[k] = null;
      continue;
    }
    out[k] = {
      len: v.length,
      prefix: v.slice(0, 8),
      placeholder: /replace-with|replace_me|CHANGEME|your-/i.test(v),
      startsRzpTest: v.startsWith("rzp_test_"),
      startsRzpLive: v.startsWith("rzp_live_"),
    };
  }
  return out;
}

console.log(
  JSON.stringify(
    [
      shape("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars"),
      shape("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.env"),
      shape("C:\\Users\\AYOOB\\OneDrive\\Desktop\\kashmiriloom\\.dev.vars"),
      shape("C:\\Users\\AYOOB\\OneDrive\\Desktop\\kashmiriloom\\.dev.vars.example"),
    ],
    null,
    2,
  ),
);
