/**
 * Push RAZORPAY_* from preview .dev.vars to Worker secrets without printing values.
 */
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const preview = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const envPath = path.join(preview, ".dev.vars");
if (!existsSync(envPath)) {
  console.error(JSON.stringify({ ok: false, error: "missing .dev.vars" }));
  process.exit(1);
}

function parseEnv(text) {
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[t.slice(0, i).trim()] = v;
  }
  return env;
}

const env = parseEnv(readFileSync(envPath, "utf8"));
const pairs = [
  ["RAZORPAY_MODE", env.RAZORPAY_MODE],
  ["RAZORPAY_KEY_ID", env.RAZORPAY_KEY_ID],
  ["RAZORPAY_KEY_SECRET", env.RAZORPAY_KEY_SECRET],
];

for (const [name, value] of pairs) {
  if (!value) {
    console.log(JSON.stringify({ name, ok: false, error: "missing" }));
    process.exit(1);
  }
  if (name !== "RAZORPAY_MODE" && /replace/i.test(value)) {
    console.log(JSON.stringify({ name, ok: false, error: "placeholder" }));
    process.exit(1);
  }
  const tmp = path.join(os.tmpdir(), `kl-${name}-${Date.now()}.tmp`);
  writeFileSync(tmp, value, { encoding: "utf8", mode: 0o600 });
  try {
    const result = spawnSync(
      "npx",
      ["wrangler", "secret", "put", name, "--name", "kashmiriloom-preview"],
      {
        cwd: preview,
        input: readFileSync(tmp),
        encoding: "utf8",
        shell: true,
        timeout: 60_000,
      },
    );
    const ok = result.status === 0;
    console.log(
      JSON.stringify({
        name,
        ok,
        status: result.status,
        // Never echo secret; only stderr/stdout snippets without values
        stderr: (result.stderr || "").replace(value, "[redacted]").slice(0, 200),
        stdout: (result.stdout || "").replace(value, "[redacted]").slice(0, 200),
      }),
    );
    if (!ok) process.exit(1);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      // ignore
    }
  }
}

console.log(JSON.stringify({ ok: true, updated: pairs.map(([n]) => n) }));
