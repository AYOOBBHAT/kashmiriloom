/**
 * Service-bound Argon2id hasher for Kashmiriloom preview (m=19456,t=2,p=1).
 * Public internet access is rejected. Preview Worker must send X-Argon2-Service-Key.
 */
import { argon2id, argon2Verify, setWASMModules } from "argon2-wasm-edge";
import argon2WASM from "../../node_modules/argon2-wasm-edge/wasm/argon2.wasm";
import blake2bWASM from "../../node_modules/argon2-wasm-edge/wasm/blake2b.wasm";

setWASMModules({ argon2WASM, blake2bWASM });

const PARAMS = {
  parallelism: 1,
  iterations: 2,
  memorySize: 19_456,
  hashLength: 32,
};

const MAX_BODY_BYTES = 4_096;

function authorized(request, env) {
  const expected = typeof env?.ARGON2_SERVICE_SECRET === "string" ? env.ARGON2_SERVICE_SECRET.trim() : "";
  if (expected.length < 32) {
    return false;
  }
  const provided = request.headers.get("x-argon2-service-key")?.trim() ?? "";
  return provided.length === expected.length && provided === expected;
}

async function readJson(request) {
  const lengthHeader = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(lengthHeader) && lengthHeader > MAX_BODY_BYTES) {
    return { error: "payload-too-large" };
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return { error: "payload-too-large" };
  }
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: "invalid-json" };
  }
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return argon2id({
    password,
    salt,
    ...PARAMS,
    outputType: "encoded",
  });
}

export default {
  async fetch(request, env) {
    if (!authorized(request, env)) {
      return new Response(null, { status: 404 });
    }

    const url = new URL(request.url);
    const wallStarted = Date.now();

    if (request.method === "POST" && url.pathname === "/hash") {
      const parsed = await readJson(request);
      if (parsed.error) {
        return Response.json({ ok: false, error: parsed.error }, { status: 400 });
      }
      const password = typeof parsed.body?.password === "string" ? parsed.body.password : "";
      if (password.length < 10 || password.length > 200) {
        return Response.json({ ok: false, error: "invalid-password" }, { status: 400 });
      }
      try {
        const hashStarted = Date.now();
        const hash = await hashPassword(password);
        return Response.json({
          ok: true,
          hash,
          hashMs: Date.now() - hashStarted,
          wallMs: Date.now() - wallStarted,
          params: PARAMS,
        });
      } catch {
        return Response.json({ ok: false, error: "hash-failed" }, { status: 500 });
      }
    }

    if (request.method === "POST" && url.pathname === "/verify") {
      const parsed = await readJson(request);
      if (parsed.error) {
        return Response.json({ ok: false, error: parsed.error }, { status: 400 });
      }
      const password = typeof parsed.body?.password === "string" ? parsed.body.password : "";
      const hash = typeof parsed.body?.hash === "string" ? parsed.body.hash : "";
      if (password.length > 200 || hash.length > 300) {
        return Response.json({ ok: false, error: "invalid-input" }, { status: 400 });
      }
      try {
        const verifyStarted = Date.now();
        const matches = hash.startsWith("$argon2id$") && (await argon2Verify({ password, hash }));
        return Response.json({
          ok: true,
          matches: Boolean(matches),
          verifyMs: Date.now() - verifyStarted,
          wallMs: Date.now() - wallStarted,
        });
      } catch {
        return Response.json({ ok: true, matches: false, wallMs: Date.now() - wallStarted });
      }
    }

    return new Response(null, { status: 404 });
  },
};
