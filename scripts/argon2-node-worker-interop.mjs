/**
 * Prove PHC interoperability between Node hash-wasm and Workers argon2-wasm-edge
 * with the same Argon2id parameters (m=19456,t=2,p=1,hashLength=32).
 *
 * Loads edge WASM via WebAssembly.compile (Node-compatible path for the same
 * bytes the Worker imports as CompiledWasm).
 */
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { argon2id as nodeHash, argon2Verify as nodeVerify } from "hash-wasm";
import {
  argon2id as edgeHash,
  argon2Verify as edgeVerify,
  setWASMModules,
} from "argon2-wasm-edge";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const edgeRoot = path.dirname(require.resolve("argon2-wasm-edge/package.json"));

await setWASMModules({
  argon2WASM: await WebAssembly.compile(readFileSync(path.join(edgeRoot, "wasm", "argon2.wasm"))),
  blake2bWASM: await WebAssembly.compile(readFileSync(path.join(edgeRoot, "wasm", "blake2b.wasm"))),
});

const PARAMS = {
  parallelism: 1,
  iterations: 2,
  memorySize: 19_456,
  hashLength: 32,
};

const password = "Interop-Test-Password-9!";
const salt = randomBytes(16);

const nodeEncoded = await nodeHash({
  password,
  salt,
  ...PARAMS,
  outputType: "encoded",
});

const edgeEncoded = await edgeHash({
  password,
  salt: new Uint8Array(salt),
  ...PARAMS,
  outputType: "encoded",
});

const nodeVerifiesEdge = await nodeVerify({ password, hash: edgeEncoded });
const edgeVerifiesNode = await edgeVerify({ password, hash: nodeEncoded });
const paramOk =
  nodeEncoded.includes("m=19456,t=2,p=1") && edgeEncoded.includes("m=19456,t=2,p=1");

const result = {
  ok: Boolean(nodeVerifiesEdge && edgeVerifiesNode && paramOk),
  nodePrefix: nodeEncoded.slice(0, 48),
  edgePrefix: edgeEncoded.slice(0, 48),
  nodeVerifiesEdge,
  edgeVerifiesNode,
  paramOk,
};

console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
