import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(path.join(root, "docs/phase31-kv-inc-raw.txt"), "utf8");
const start = raw.indexOf("[");
const keys = JSON.parse(raw.slice(start));
const ns = "c79badc1c8864a8eb974093370d0070d";
let deleted = 0;
let failed = 0;
const errors = [];
for (const key of keys) {
  const name = key.name;
  if (!name) continue;
  const r = spawnSync(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    ["exec", "wrangler", "kv", "key", "delete", `--namespace-id=${ns}`, "--remote", name],
    { cwd: root, encoding: "utf8", shell: true, timeout: 60_000 },
  );
  if (r.status === 0) deleted += 1;
  else {
    failed += 1;
    if (errors.length < 5) errors.push((r.stderr || r.stdout || "").slice(0, 200));
  }
  if (deleted % 25 === 0) {
    console.log(JSON.stringify({ deleted, failed, of: keys.length }));
  }
}
const out = { listed: keys.length, deleted, failed, errors };
writeFileSync(path.join(root, "docs/phase3-1-kv-purge.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
