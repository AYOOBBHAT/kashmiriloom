/**
 * Unavoidable OpenNext 1.20.15 workaround.
 *
 * Next.js `NextServer#getMiddlewareManifest()` still does
 * `require(this.middlewareManifestPath)`. Workerd/esbuild rejects that
 * dynamic require (`Dynamic require of "/.next/server/middleware-manifest.json"
 * is not supported`).
 *
 * OpenNext used to AST-patch this method to return the inlined JSON
 * (see opennextjs-cloudflare#712 — patch removed as "taken care of by was").
 * On Next 16.4.2 + OpenNext 1.20.15 the require() path still exists and is
 * not covered by `inlineLoadManifest` (which only patches load-manifest.js).
 * Upstream: opennextjs-cloudflare#1380 / #1232.
 *
 * This script patches the generated Worker bundle only — not node_modules.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const handlerPath = join(
  root,
  ".open-next",
  "server-functions",
  "default",
  "handler.mjs",
);
const manifestPath = join(
  root,
  ".open-next",
  "server-functions",
  "default",
  ".next",
  "server",
  "middleware-manifest.json",
);

if (!existsSync(handlerPath)) {
  console.error(`[patch-middleware-manifest] missing ${handlerPath}`);
  process.exit(1);
}

const manifest = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, "utf8"))
  : { version: 3, middleware: {}, sortedMiddleware: [], functions: {} };

const replacement = `getMiddlewareManifest(){return this.minimalMode?null:${JSON.stringify(manifest)}}`;

const patterns = [
  /getMiddlewareManifest\(\)\s*\{\s*return\s+this\.minimalMode\s*\?\s*null\s*:\s*require\(\s*this\.middlewareManifestPath\s*\)\s*\}/g,
  /getMiddlewareManifest\(\)\s*\{\s*if\s*\(\s*this\.minimalMode\s*\)\s*\{\s*return\s+null\s*;\s*\}\s*else\s*\{\s*const\s+manifest\s*=\s*require\(\s*this\.middlewareManifestPath\s*\)\s*;\s*return\s+manifest\s*;\s*\}\s*\}/g,
];

let source = readFileSync(handlerPath, "utf8");
let replacements = 0;
for (const pattern of patterns) {
  const next = source.replace(pattern, () => {
    replacements += 1;
    return replacement;
  });
  source = next;
}

if (replacements === 0) {
  if (source.includes("require(this.middlewareManifestPath)")) {
    console.error(
      "[patch-middleware-manifest] require(this.middlewareManifestPath) still present but pattern did not match",
    );
    process.exit(1);
  }
  console.log(
    "[patch-middleware-manifest] no dynamic require found (already patched or unused)",
  );
  process.exit(0);
}

writeFileSync(handlerPath, source);
console.log(
  `[patch-middleware-manifest] patched ${replacements} getMiddlewareManifest site(s) in handler.mjs`,
);
