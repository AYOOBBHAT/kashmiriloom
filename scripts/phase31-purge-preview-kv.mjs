import { writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ns = "c79badc1c8864a8eb974093370d0070d";
const listed = spawnSync(
  "pnpm",
  ["exec", "wrangler", "kv", "key", "list", `--namespace-id=${ns}`, "--remote"],
  { cwd: root, encoding: "utf8", shell: true },
);
if (listed.status !== 0) {
  console.error(listed.stderr || listed.stdout);
  process.exit(1);
}
const start = listed.stdout.indexOf("[");
const keys = JSON.parse(listed.stdout.slice(start));
const targets = keys.filter((k) => String(k.name || "").startsWith("incremental-cache/"));
let deleted = 0;
let failed = 0;
for (const key of targets) {
  const r = spawnSync(
    "pnpm",
    ["exec", "wrangler", "kv", "key", "delete", `--namespace-id=${ns}`, "--remote", key.name],
    { cwd: root, encoding: "utf8", shell: true },
  );
  if (r.status === 0) deleted += 1;
  else failed += 1;
}
const out = { totalListed: keys.length, incremental: targets.length, deleted, failed };
writeFileSync(path.join(root, "docs/phase3-1-kv-purge.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
