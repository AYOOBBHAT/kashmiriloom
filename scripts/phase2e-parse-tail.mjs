import { readFileSync } from "node:fs";

const raw = readFileSync("docs/phase2e-tail-shop.jsonl", "utf8");
const objs = [];
let buf = "";
let depth = 0;
let inStr = false;
let esc = false;
for (const ch of raw) {
  buf += ch;
  if (inStr) {
    if (esc) esc = false;
    else if (ch === "\\") esc = true;
    else if (ch === '"') inStr = false;
    continue;
  }
  if (ch === '"') {
    inStr = true;
    continue;
  }
  if (ch === "{") depth++;
  if (ch === "}") {
    depth--;
    if (depth === 0 && buf.trim()) {
      try {
        objs.push(JSON.parse(buf));
      } catch {
        // ignore
      }
      buf = "";
    }
  }
}
console.log(JSON.stringify({ parsed: objs.length }));
const interesting = objs.filter((j) => {
  const url = String(j.event?.request?.url || "");
  return url.includes("/shop") || url.includes("/products") || url.includes("/register") || j.outcome === "canceled" || j.outcome === "exception";
});
console.log(JSON.stringify({ interesting: interesting.length }));
for (const j of interesting.slice(-12)) {
  const logs = (j.logs || [])
    .map((l) => (Array.isArray(l.message) ? l.message.join(" ") : JSON.stringify(l.message)))
    .map((s) => String(s).slice(0, 220));
  console.log(
    JSON.stringify({
      outcome: j.outcome,
      wall: j.wallTime,
      cpu: j.cpuTime,
      url: j.event?.request?.url,
      exc: (j.exceptions || []).map((e) => `${e.name}:${String(e.message || "").slice(0, 160)}`),
      logs,
    }),
  );
}
