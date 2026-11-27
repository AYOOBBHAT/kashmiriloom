# Phase 2C — Argon2id on Cloudflare Workers

## Evidence

| Environment | Result | Detail |
|-------------|--------|--------|
| Local Node (Vercel-like) | OK | `hash-wasm` hash ~45–136 ms, verify ~41 ms, `$argon2id$v=19$m=19456,t=2,p=1$…` |
| Isolated Worker `kashmiriloom-argon2-probe` | Fail | `CompileError: WebAssembly.compile(): Wasm code generation disallowed by embedder` (`wallMs: 0`) |
| OpenNext preview `/api/preview/argon2-probe` | Fail | Same `CompileError` |

Conclusion: failure is **runtime WASM loading**, not Worker CPU limits, not Atlas, not session cookies, and not Argon2 parameter strength. `hash-wasm` embeds WASM and calls `WebAssembly.compile()` at runtime, which Cloudflare disallows.

Staging DB check: 2 customers with full hashes; no partial records without `passwordHash`.

## Alternatives (same security parameters)

Keep **Argon2id** with **m=19456, t=2, p=1, hashLength=32**. Do not lower costs.

1. **`argon2-wasm-edge`** — hash-wasm-compatible API; loads precompiled `.wasm` via Workers module imports (`setWASMModules`). Trade-off: extra dependency; must prove PHC interoperability with existing hashes.
2. **`argon2id` (openpgpjs) + custom Wasm instantiate** — Cloudflare-documented pattern. Trade-off: custom PHC encode/decode; OpenNext bundling of `.wasm`.
3. **Weaken memory / switch to bcrypt for customers** — rejected (security regression / parameter change).
4. **Offload hashing to another service** — speculative infrastructure; out of scope.

## Chosen path (implemented)

Use a **service-bound Worker** (`kashmiriloom-argon2-probe`) that runs `argon2-wasm-edge` with Cloudflare `CompiledWasm` imports:

- Same Argon2id parameters (`m=19456,t=2,p=1,hashLength=32`).
- Preview app calls `ARGON2_HASHER` via OpenNext `getCloudflareContext()` when `OPEN_NEXT_ORIGIN` is set.
- Node / Vercel keep `hash-wasm` (unchanged production path).

Trade-offs: one internal Worker hop for customer hash/verify on preview; password bytes cross a same-account service binding (not the public Internet). Directly importing `.wasm` into the Next/Turbopack graph failed (`default` export missing); the isolated Worker already proved CF-compatible hashing.
