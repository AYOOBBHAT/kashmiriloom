# Phase 3.14 — Production configuration repair (local only)

**Date:** 2026-11-27  
**Input:** `docs/phase3-13-wrangler-config-drift-report.md`  
**Objective:** Repair local `wrangler.production.jsonc` to a coherent production-candidate shape matching remote bindings, **without** changing the deployed Worker.

**Restrictions honored:** No deploy; no Worker version upload; no dashboard/DNS/route/Vercel changes; no secret values printed; no application behavior changes; no OpenNext generated-file edits.

---

## Executive verdict

Local `wrangler.production.jsonc` is repaired:

- Exactly **one** `WORKER_SELF_REFERENCE` → `kashmiriloom` with `environment: "production"`
- `ARGON2_HASHER` restored → `kashmiriloom-argon2` with `environment: "production"`
- KV / D1 / DO / migrations / compatibility preserved
- `preview_urls: false`, `workers_dev: false`, no routes/domains
- Vars preserved: `NEXTJS_ENV=production`, `EMAIL_FROM=support@kashmiriloom.com`
- Observability sampling kept at **5%** (`0.05`), with nested logs/traces rates set to avoid Wrangler normalize-to-1 drift

**Deployed Worker unchanged.** Active version remains `629a525f-8b4c-422f-adf2-90b3b8777aa5` at 100%.

**maxAge warning:** Clearing Google OAuth cookies with `maxAge: 0` is **intentional**. Effective runtime value is `0`. No app change in this phase.

---

## 1. Remote baseline inspected (read-only)

| Item | Value |
| --- | --- |
| Active deployment | `38afda21-…` → version `629a525f-…` @ 100% |
| Subdomain | `workers.dev` off; `previews_enabled: false` |
| Observability | enabled; top/logs/traces `head_sampling_rate: 0.05`; traces `enabled: false` |
| Compatibility | `2025-10-08`; flags `nodejs_compat`, `global_fetch_strictly_public` |
| Plain vars | `NEXTJS_ENV=production`, `EMAIL_FROM=support@kashmiriloom.com` |
| `WORKER_SELF_REFERENCE` | `kashmiriloom` + `environment: production` |
| `ARGON2_HASHER` | `kashmiriloom-argon2` + `environment: production` |
| KV | `NEXT_INC_CACHE_KV` id `5b589316e16948a5bf799c569671a6c5` |
| D1 | `NEXT_TAG_CACHE_D1` id `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` (name `kashmiriloom-tag-cache`) |
| DO | `NEXT_CACHE_DO_QUEUE` / `DOQueueHandler` |
| Secrets | Present by name only; values not read into this report |

---

## 2. Pre-repair local state

Working tree (post Phase 3.13 accidental Wrangler “update local from remote”) was **unsafe**:

- Duplicate `WORKER_SELF_REFERENCE` (plain + `environment: production`)
- **`ARGON2_HASHER` missing**
- `preview_urls: false` already present
- Nested observability rates already `0.05`
- KV/D1/DO ids intact

Committed `HEAD` was safer but incomplete vs remote (no `preview_urls`, no `environment` on services, top-level-only observability).

---

## 3. Repair applied

File updated: `wrangler.production.jsonc` only.

### Semantic changes vs `HEAD`

| Field | Before (`HEAD`) | After (repaired) |
| --- | --- | --- |
| `preview_urls` | absent (Wrangler resolves to `true`) | `false` |
| `WORKER_SELF_REFERENCE` | one entry, no `environment` | one entry, `environment: "production"` |
| `ARGON2_HASHER` | present, no `environment` | present, `environment: "production"` |
| `observability.logs` | absent | `{ enabled: true, head_sampling_rate: 0.05 }` |
| `observability.traces` | absent | `{ enabled: false, head_sampling_rate: 0.05 }` |
| KV / D1 / DO / migrations / vars / `workers_dev` / compat | unchanged values | unchanged values |

### Semantic changes vs corrupted working tree

| Field | Corrupted working | After (repaired) |
| --- | --- | --- |
| `WORKER_SELF_REFERENCE` | **two** entries | **one** with `environment: "production"` |
| `ARGON2_HASHER` | **missing** | restored with `environment: "production"` |
| Other bindings / vars / preview / sampling | largely ok | preserved / aligned |

### Exact `git diff` vs `HEAD`

```diff
diff --git a/wrangler.production.jsonc b/wrangler.production.jsonc
index f572725..045108b 100644
--- a/wrangler.production.jsonc
+++ b/wrangler.production.jsonc
@@ -1,78 +1,101 @@
 {
-  "$schema": "node_modules/wrangler/config-schema.json",
-  // Phase 3.7B.1 — production candidate: no public workers.dev / routes until authorized.
-  // Do NOT deploy until a separate authorization is granted.
-  // Do NOT reuse preview KV / D1 IDs from wrangler.jsonc.
-  // Default scripts (pnpm cf:deploy) continue to use wrangler.jsonc (preview).
-  "name": "kashmiriloom",
-  "main": ".open-next/worker.js",
-  "compatibility_date": "2025-10-08",
-  "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
-  // Keep the storefront off workers.dev while Vercel remains production.
-  "workers_dev": false,
-  "rules": [
-    { "type": "CompiledWasm", "globs": ["**/*.wasm"], "fallthrough": true }
-  ],
-  "assets": {
-    "directory": ".open-next/assets",
-    "binding": "ASSETS"
-  },
-  "observability": {
-    "enabled": true,
-    "head_sampling_rate": 0.05
-  },
-  // Non-secret runtime flags only. Secrets go in Wrangler secrets / dashboard.
-  // Do NOT set PREVIEW_STAGING_GUARD here.
-  "vars": {
-    "NEXTJS_ENV": "production",
-    "EMAIL_FROM": "support@kashmiriloom.com"
-  },
-  "services": [
-    {
-      "binding": "WORKER_SELF_REFERENCE",
-      "service": "kashmiriloom"
-    },
-    {
-      "binding": "ARGON2_HASHER",
-      "service": "kashmiriloom-argon2"
-    }
-  ],
-  "kv_namespaces": [
-    {
-      "binding": "NEXT_INC_CACHE_KV",
-      // Provisioned Phase 3.5 — title kashmiriloom-inc-cache
-      "id": "5b589316e16948a5bf799c569671a6c5"
-    }
-  ],
-  "d1_databases": [
-    {
-      "binding": "NEXT_TAG_CACHE_D1",
-      "database_name": "kashmiriloom-tag-cache",
-      // Provisioned Phase 3.5
-      "database_id": "0b8ca84c-1d1e-4ed6-954e-fe49bac0da29"
-    }
-  ],
-  // Optional R2 incremental cache — only after R2 subscription is verified available.
-  // Uncomment and bind when open-next.config switches to r2-incremental-cache (future phase).
-  // "r2_buckets": [
-  //   { "binding": "NEXT_INC_CACHE_R2", "bucket_name": "kashmiriloom-inc-cache" }
-  // ],
-  "durable_objects": {
-    "bindings": [
-      {
-        "name": "NEXT_CACHE_DO_QUEUE",
-        "class_name": "DOQueueHandler"
-      }
-    ]
-  },
-  "migrations": [
-    {
-      "tag": "v1",
-      "new_sqlite_classes": ["DOQueueHandler"]
-    }
-  ]
-  // Custom domains / routes: do not activate until cutover authorization.
-  // Example (NOT ENABLED):
-  // "routes": [{ "pattern": "www.example.com/*", "zone_name": "example.com" }]
-  // "custom_domains" / triggers: none configured.
+	"$schema": "node_modules/wrangler/config-schema.json",
+	// Phase 3.7B.1 — production candidate: no public workers.dev / routes until authorized.
+	// Do NOT deploy until a separate authorization is granted.
+	// Do NOT reuse preview KV / D1 IDs from wrangler.jsonc.
+	// Default scripts (pnpm cf:deploy) continue to use wrangler.jsonc (preview).
+	// Phase 3.14 — repaired local config to match remote binding shape (no deploy).
+	"name": "kashmiriloom",
+	"main": ".open-next/worker.js",
+	"compatibility_date": "2025-10-08",
+	"compatibility_flags": [
+		"nodejs_compat",
+		"global_fetch_strictly_public"
+	],
+	// Keep the storefront off workers.dev while Vercel remains production.
+	"workers_dev": false,
+	"preview_urls": false,
+	"rules": [
+		{
+			"type": "CompiledWasm",
+			"globs": [
+				"**/*.wasm"
+			],
+			"fallthrough": true
+		}
+	],
+	"assets": {
+		"directory": ".open-next/assets",
+		"binding": "ASSETS"
+	},
+	"observability": {
+		"enabled": true,
+		"head_sampling_rate": 0.05,
+		"logs": {
+			"enabled": true,
+			"head_sampling_rate": 0.05
+		},
+		"traces": {
+			"enabled": false,
+			"head_sampling_rate": 0.05
+		}
+	},
+	// Non-secret runtime flags only. Secrets go in Wrangler secrets / dashboard.
+	// Do NOT set PREVIEW_STAGING_GUARD here.
+	"vars": {
+		"NEXTJS_ENV": "production",
+		"EMAIL_FROM": "support@kashmiriloom.com"
+	},
+	"services": [
+		{
+			"binding": "WORKER_SELF_REFERENCE",
+			"service": "kashmiriloom",
+			"environment": "production"
+		},
+		{
+			"binding": "ARGON2_HASHER",
+			"service": "kashmiriloom-argon2",
+			"environment": "production"
+		}
+	],
+	"kv_namespaces": [
+		{
+			"binding": "NEXT_INC_CACHE_KV",
+			// Provisioned Phase 3.5 — title kashmiriloom-inc-cache
+			"id": "5b589316e16948a5bf799c569671a6c5"
+		}
+	],
+	"d1_databases": [
+		{
+			"binding": "NEXT_TAG_CACHE_D1",
+			"database_name": "kashmiriloom-tag-cache",
+			// Provisioned Phase 3.5
+			"database_id": "0b8ca84c-1d1e-4ed6-954e-fe49bac0da29"
+		}
+	],
+	// Optional R2 incremental cache — only after R2 subscription is verified available.
+	// Uncomment and bind when open-next.config switches to r2-incremental-cache (future phase).
+	// "r2_buckets": [
+	//   { "binding": "NEXT_INC_CACHE_R2", "bucket_name": "kashmiriloom-inc-cache" }
+	// ],
+	"durable_objects": {
+		"bindings": [
+			{
+				"name": "NEXT_CACHE_DO_QUEUE",
+				"class_name": "DOQueueHandler"
+			}
+		]
+	},
+	"migrations": [
+		{
+			"tag": "v1",
+			"new_sqlite_classes": [
+				"DOQueueHandler"
+			]
+		}
+	]
+	// Custom domains / routes: do not activate until cutover authorization.
+	// Example (NOT ENABLED):
+	// "routes": [{ "pattern": "www.example.com/*", "zone_name": "example.com" }]
+	// "custom_domains" / triggers: none configured.
 }
```

`git diff --stat`: `wrangler.production.jsonc | 175 ++++++++++++++++++++++++++--------------------` (99 insertions, 76 deletions; includes indentation/formatting).

---

## 4. Validation results

### A. JSONC parse via Wrangler (`unstable_readConfig`)

Command (local, no upload):

```text
pnpm exec node --input-type=module -e "import { unstable_readConfig } from 'wrangler'; ..."
```

Result: config loads successfully with expected resolved fields (services, KV, D1, DO, migrations, vars, observability, `preview_urls: false`, `workers_dev: false`).

### B. Binding checklist (25/25 passed)

Custom validator + Wrangler parse agreed:

| Check | Result |
| --- | --- |
| `name=kashmiriloom` | PASS |
| `workers_dev=false` | PASS |
| `preview_urls=false` | PASS |
| `compatibility_date=2025-10-08` | PASS |
| compat flags include both required | PASS |
| `NEXTJS_ENV=production` | PASS |
| `EMAIL_FROM=support@kashmiriloom.com` | PASS |
| no routes | PASS |
| exactly one `WORKER_SELF_REFERENCE` with `environment=production` | PASS |
| exactly one `ARGON2_HASHER` → `kashmiriloom-argon2` + `environment=production` | PASS |
| no duplicate service binding names | PASS |
| KV `NEXT_INC_CACHE_KV` / `5b589316…` | PASS |
| D1 `NEXT_TAG_CACHE_D1` / name + `0b8ca84c…` | PASS |
| DO `NEXT_CACHE_DO_QUEUE` / `DOQueueHandler` | PASS |
| migration `v1` / `DOQueueHandler` | PASS |
| observability sampling `0.05` (top + logs + traces) | PASS |
| logs enabled true / traces enabled false | PASS |

### C. Remote alignment (non-secret)

| Local | Remote active version | Match |
| --- | --- | --- |
| Self-ref service + env | same | YES |
| Argon2 service + env | same | YES |
| KV id | same | YES |
| D1 id | same | YES |
| DO class | same | YES |
| Plain vars | same | YES |
| Sampling 0.05 | same | YES |
| preview off / workers_dev off | same | YES |

### D. Intentionally not run

`wrangler deploy` / `versions upload` / `--dry-run` against this Worker were **not** executed. Dry-run still enters the dashboard-config compare path and can rewrite local config when prompts are auto-answered. Validation used parse-only APIs instead.

---

## 5. Duplicate `maxAge` investigation (no code change)

### Intent

Google OAuth callback cookies (`kashmiriloom-google-state`, `kashmiriloom-google-next`, `kashmiriloom-google-link`) are short-lived PKCE/state cookies. After the callback finishes (success or failure), `clearGoogleCookies` must expire them immediately.

### Source

`app/auth/callback/google/route.ts`:

```ts
function clearGoogleCookies(response: NextResponse) {
  const options = { ...googleCookieOptions(process.env.NODE_ENV), maxAge: 0 };
  ...
}
```

`googleCookieOptions()` supplies path/security/`maxAge: 600` for **setting** cookies. Spreading then overriding with `maxAge: 0` is the clear/expire path.

### Bundle warning

OpenNext/esbuild folds the spread into:

```js
{ ..., path:"/auth/callback/google", maxAge:600, maxAge:0 }
```

### Effective value

JavaScript last-duplicate-key wins → **`maxAge: 0`**. Cookie clear behavior is correct.

### Phase 3.14 decision

- Confirmed immediate expiry is intentional.
- Documented only; **no application edit**; **no OpenNext output edit**.
- Optional later cleanup (out of scope): omit `maxAge` from the shared helper when building clear options to silence the warning without changing behavior.

---

## 6. What was not changed

- Deployed Worker / active version / traffic split
- Cloudflare dashboard settings
- DNS, routes, custom domains
- Vercel
- Application source / OpenNext generated artifacts
- Secret values (not modified, not printed)

---

## Bottom line

Local production Wrangler config is repaired and validates against remote binding shape. Deploy remains unauthorized and unattempted. The Google OAuth `maxAge` warning is a benign compile artifact around an intentional expire-now clear.
