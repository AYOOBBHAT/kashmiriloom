import mongoose from "mongoose";
import { existsSync, readFileSync } from "node:fs";

function load(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[k] ??= v;
  }
}
load("C:\\Users\\AYOOB\\kashmiriloom-cf-preview\\.dev.vars");

await mongoose.connect(process.env.MONGODB_URI, {
  bufferCommands: false,
  serverSelectionTimeoutMS: 5_000,
  maxPoolSize: 2,
  maxIdleTimeMS: 10_000,
});
const c = mongoose.connection.getClient();
console.log(
  JSON.stringify(
    {
      before: {
        readyState: mongoose.connection.readyState,
        closed: c.closed,
        topology: Boolean(c.topology),
      },
    },
    null,
    2,
  ),
);
await c.close(true);
console.log(
  JSON.stringify(
    {
      afterClose: {
        readyState: mongoose.connection.readyState,
        closed: c.closed,
        topology: Boolean(c.topology),
      },
    },
    null,
    2,
  ),
);
await mongoose.disconnect().catch(() => undefined);
