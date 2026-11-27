/**
 * Phase 3.7A verification orchestrator.
 * Uses ephemeral wrangler remote caller + Node hash-wasm interop.
 * Never prints ARGON2_SERVICE_SECRET or full passwords beyond synthetic labels.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { argon2id as nodeHash, argon2Verify as nodeVerify } from "hash-wasm";
import { randomBytes } from "node:crypto";

const PARAMS = {
  parallelism: 1,
  iterations: 2,
  memorySize: 19_456,
  hashLength: 32,
};

const SYNTHETIC = "Phase37A-Synthetic-Password-9!";
const ROOT = new URL(".", import.meta.url);
const results = [];

function record(name, pass, detail = {}) {
  results.push({ name, pass: Boolean(pass), ...detail });
  console.log(JSON.stringify({ check: name, pass: Boolean(pass), ...detail }));
}

/** Status and body first. Never parse an empty hasher 404. Does not log headers or body text. */
async function readResponse(res) {
  const status = res.status;
  const upstream = res.headers.get("x-verify-upstream-status");
  const text = await res.text();
  if (text.length === 0) {
    return { status, upstream, empty: true, payload: null };
  }
  try {
    return { status, upstream, empty: false, payload: JSON.parse(text) };
  } catch {
    return { status, upstream, empty: false, payload: null };
  }
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitReady(base, attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`${base}/?mode=missing-key&path=/hash`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      // Any HTTP response means the ephemeral caller is up.
      if (res.status > 0) return;
    } catch {
      // retry
    }
    await sleep(1000);
  }
  throw new Error("ephemeral verify caller did not become ready");
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;

const child = spawn(
  "pnpm",
  [
    "exec",
    "wrangler",
    "dev",
    "-c",
    "./scripts/argon2-production-worker/verify-caller.wrangler.jsonc",
    "--remote",
    "--ip",
    "127.0.0.1",
    "--port",
    String(port),
    "--show-interactive-dev-session",
    "false",
  ],
  {
    cwd: new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
    env: { ...process.env },
  },
);

let childLog = "";
child.stdout.on("data", (d) => {
  childLog += d.toString();
});
child.stderr.on("data", (d) => {
  childLog += d.toString();
});

function scrubLog(text) {
  return text
    .replace(/ARGON2_SERVICE_SECRET=\S+/g, "ARGON2_SERVICE_SECRET=[redacted]")
    .replace(/x-argon2-service-key["']?\s*[:=]\s*["']?[^"'\s]+/gi, "x-argon2-service-key=[redacted]");
}

try {
  await waitReady(base);

  // 1) Missing auth via service binding → upstream 404
  {
    const res = await fetch(`${base}/?mode=missing-key&path=/hash`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: SYNTHETIC }),
    });
    const upstream = res.headers.get("x-verify-upstream-status");
    record("invalid-auth-missing-key", res.status === 404 || upstream === "404", {
      status: res.status,
      upstream,
    });
  }

  // 2) Wrong auth → 404
  {
    const res = await fetch(`${base}/?mode=wrong-key&path=/hash`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: SYNTHETIC }),
    });
    const upstream = res.headers.get("x-verify-upstream-status");
    record("invalid-auth-wrong-key", res.status === 404 || upstream === "404", {
      status: res.status,
      upstream,
    });
  }

  // 3) Valid hash via private service binding
  let workerHash = "";
  {
    const res = await fetch(`${base}/?mode=valid&path=/hash`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: SYNTHETIC }),
    });
    const body = await readResponse(res);
    if (body.empty || !body.payload) {
      record("private-service-hash", false, {
        status: body.status,
        upstream: body.upstream,
        empty: body.empty,
      });
    } else {
      workerHash = typeof body.payload.hash === "string" ? body.payload.hash : "";
      const prefixOk = workerHash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$");
      record("private-service-hash", body.status === 200 && body.payload.ok === true && prefixOk, {
        status: body.status,
        hashPrefix: workerHash.slice(0, 48),
        params: body.payload.params,
      });
    }
  }

  // 4) Node-generated PHC verifies on Worker
  const nodeHashValue = await nodeHash({
    password: SYNTHETIC,
    salt: randomBytes(16),
    ...PARAMS,
    outputType: "encoded",
  });
  {
    const res = await fetch(`${base}/?mode=valid&path=/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: SYNTHETIC, hash: nodeHashValue }),
    });
    const body = await readResponse(res);
    if (body.empty || !body.payload) {
      record("node-hash-verifies-on-worker", false, {
        status: body.status,
        upstream: body.upstream,
        empty: body.empty,
      });
    } else {
      record("node-hash-verifies-on-worker", body.status === 200 && body.payload.ok === true && body.payload.matches === true, {
        status: body.status,
        nodePrefix: nodeHashValue.slice(0, 48),
      });
    }
  }

  // 5) Worker-generated PHC verifies on Node
  {
    const matches = workerHash
      ? await nodeVerify({ password: SYNTHETIC, hash: workerHash })
      : false;
    record("worker-hash-verifies-on-node", matches === true, {
      workerPrefix: workerHash.slice(0, 48),
    });
  }

  // 6) Oversized body rejected
  {
    const oversized = JSON.stringify({ password: "x".repeat(5000) });
    const res = await fetch(`${base}/?mode=valid&path=/hash`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversized,
    });
    const body = await readResponse(res);
    record("oversized-body-rejected", !body.empty && body.status === 400 && body.payload?.error === "payload-too-large", {
      status: body.status,
      upstream: body.upstream,
      empty: body.empty,
      error: body.payload?.error,
    });
  }

  // 7) Invalid password length rejected
  {
    const res = await fetch(`${base}/?mode=valid&path=/hash`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "short" }),
    });
    const body = await readResponse(res);
    record("invalid-password-rejected", !body.empty && body.status === 400 && body.payload?.error === "invalid-password", {
      status: body.status,
      upstream: body.upstream,
      empty: body.empty,
      error: body.payload?.error,
    });
  }

  // 8) Public workers.dev denial (workers_dev: false)
  {
    const publicUrl = "https://kashmiriloom-argon2.kashmiriloom.workers.dev/hash";
    try {
      const res = await fetch(publicUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: SYNTHETIC }),
      });
      // Expect Error 10042 / 404 / not found — never a successful hash.
      let body = "";
      try {
        body = await res.text();
      } catch {
        body = "";
      }
      const looksLikeHash = body.includes("$argon2id$");
      record("public-unauthenticated-denied", res.status !== 200 || !looksLikeHash, {
        status: res.status,
        bodySnippet: body.slice(0, 120).replace(/\s+/g, " "),
      });
    } catch (err) {
      record("public-unauthenticated-denied", true, {
        status: "network-error",
        errorName: err?.name,
      });
    }
  }
} finally {
  child.kill("SIGTERM");
  await sleep(1500);
  try {
    child.kill("SIGKILL");
  } catch {
    // ignore
  }
}

const failed = results.filter((r) => !r.pass);
console.log(
  JSON.stringify(
    {
      ok: failed.length === 0,
      passed: results.filter((r) => r.pass).length,
      failed: failed.length,
      results,
      ephemeralLogSnippet: scrubLog(childLog).slice(-800),
    },
    null,
    2,
  ),
);

if (failed.length > 0) process.exit(1);
