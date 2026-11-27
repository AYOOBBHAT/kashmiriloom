# Phase 3.13 — Wrangler config drift & duplicate `maxAge` (read-only)

**Date:** 2026-11-27  
**Scope:** Read-only investigation of `wrangler.production.jsonc` vs remote Worker `kashmiriloom`, plus OpenNext bundle `maxAge` duplicate-key warning.  
**Restrictions honored:** No Wrangler “yes” prompts answered in this phase; no upload/deploy; no dashboard/DNS/route changes; no application or generated-file edits; secrets not printed.

---

## Executive verdict

1. **Remote production sampling is already 5% (`0.05`), not 100%.** The Wrangler deploy warning that looked like “remote = 1” was a **local-normalization artifact** (nested `logs`/`traces` default to `1` when omitted), combined with a **diff direction** that is easy to misread (`diff(remote, local)` → `-` = remote, `+` = local).
2. **`preview_urls` drift** comes from Wrangler defaulting omitted `preview_urls` to `true` when there are no routes — even when `workers_dev: false`. Remote subdomain API currently has `previews_enabled: false`.
3. **`WORKER_SELF_REFERENCE`:** remote has a **single** binding with `environment: "production"`. Committed local has a single binding **without** `environment`. The working tree was corrupted by an earlier “update local from remote” answer and now has **duplicate** self-refs and is **missing `ARGON2_HASHER`**.
4. **D1 ID/name match** remote and account inventory.
5. **Duplicate `maxAge`** is **application source** (`{ ...googleCookieOptions(), maxAge: 0 }`), preserved by OpenNext/esbuild as a literal with both keys. **Runtime effective value is `0`** (last key wins).

**Deploy status of the investigated attempt:** terminal shows continue = **no** (no script upload). Local file was still rewritten because update-local = **yes** in that earlier interactive session.

---

## Evidence sources

| Source | Result |
| --- | --- |
| `git show HEAD:wrangler.production.jsonc` | Committed baseline (single self-ref, no `preview_urls`, top-level sampling `0.05` only, includes `ARGON2_HASHER`) |
| Working `wrangler.production.jsonc` | Drifted after Wrangler patch (duplicate self-ref, nested sampling, `preview_urls: false`, **no `ARGON2_HASHER`**) |
| Terminal `1.txt` Wrangler deploy attempt | Duplicate `maxAge` warning; config-diff warning; continue=no; update-local=yes |
| Cloudflare API `script-settings` / `workers/services` | Observability `head_sampling_rate: 0.05` (top + logs + traces) |
| Cloudflare API `.../subdomain` | `enabled: false`, `previews_enabled: false` |
| Cloudflare API active deployment / version `629a525f-…` | 100% traffic; service bindings include `WORKER_SELF_REFERENCE` + `ARGON2_HASHER` both with `environment: "production"`; D1 id `0b8ca84c-…` |
| Cloudflare API D1 list | `uuid=0b8ca84c-1d1e-4ed6-954e-fe49bac0da29`, `name=kashmiriloom-tag-cache` |
| Wrangler 4.159.0 `cli.js` | `getRemoteConfigDiff`, `normalizeObservability`, `getSubdomainValuesAPIMock`, `getConfigPatch` |
| Source + `.open-next/.../handler.mjs` | `maxAge:600,maxAge:0` from `clearGoogleCookies` |

---

## 1. Local vs remote configuration snapshot

### Committed local (`HEAD`) — intended production candidate

- `workers_dev: false`
- `preview_urls`: **absent**
- `observability`: `{ enabled: true, head_sampling_rate: 0.05 }` only (no nested `logs`/`traces`)
- `services`:
  - `WORKER_SELF_REFERENCE` → `kashmiriloom` (**no** `environment`)
  - `ARGON2_HASHER` → `kashmiriloom-argon2` (**no** `environment`)
- D1: `NEXT_TAG_CACHE_D1` / name `kashmiriloom-tag-cache` / id `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29`

### Working tree (post “update local from remote”)

- Nested `observability.logs` / `observability.traces` sampling `0.05`
- `preview_urls: false`
- `services`: **two** `WORKER_SELF_REFERENCE` entries (one plain, one `environment: "production"`)
- **`ARGON2_HASHER` missing**
- D1 id/name unchanged

### Remote (live APIs, no mutation)

- Active deployment version: `629a525f-8b4c-422f-adf2-90b3b8777aa5` (100%)
- `last_deployed_from: "dash"` (triggers Wrangler’s dashboard-config diff path)
- Default service environment name: `"production"`
- Subdomain: workers.dev **off**, preview URLs **off**
- Observability sampling: **0.05** everywhere measured
- Service bindings on active version:
  - `WORKER_SELF_REFERENCE` → `kashmiriloom`, `environment: "production"`
  - `ARGON2_HASHER` → `kashmiriloom-argon2`, `environment: "production"`
- D1 binding id `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` (API listing name `kashmiriloom-tag-cache`)

---

## 2. Why `preview_urls` differs

### Mechanism

Wrangler compare path uses `getSubdomainValuesAPIMock`:

- If `preview_urls` is **omitted** from the config file, it defaults to `routes.length === 0` → **`true`**, not to the value of `workers_dev`.
- Committed production config sets `workers_dev: false` but omits `preview_urls`, and has no routes → **resolved local `preview_urls = true`**.
- Remote subdomain status: `previews_enabled: false` → constructed remote config `preview_urls: false`.

### Diff polarity (critical)

`getRemoteConfigDiff` runs `diffJsonObjects(remote, local)`:

- `-` lines = **remote**
- `+` lines = **local**

Terminal excerpt therefore means:

```text
- preview_urls: false   # remote
+ preview_urls: true    # local resolved
```

Uploading with the committed file (no explicit `preview_urls`) would have **enabled** preview URLs on the remote Worker — the opposite of the production-hardening intent.

### After the accidental local patch

`getConfigPatch` writes `diff[key].__old` (remote) into the local file → working tree correctly gained `"preview_urls": false`, matching remote. That field should be kept when the file is repaired manually later.

---

## 3. Production D1 database ID and name

| Check | Value | Status |
| --- | --- | --- |
| Local `database_id` | `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` | Match |
| Local `database_name` | `kashmiriloom-tag-cache` | Match |
| Remote version binding `database_id` | `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` | Match |
| Account D1 API `name` for that UUID | `kashmiriloom-tag-cache` | Match |

The Wrangler diff noise around `database_name` is cosmetic: remote binding metadata used in the compare often lacks the human name while local config includes it. **IDs are identical; no D1 retarget risk from name omission alone.**

---

## 4. `WORKER_SELF_REFERENCE` environment differences

| Location | Binding shape |
| --- | --- |
| Remote active version | One entry: `service: "kashmiriloom"`, `environment: "production"` |
| Committed local | One entry: `service: "kashmiriloom"` (**no** `environment`) |
| Working local (patched) | **Two** entries: plain + `environment: "production"` |

### Why Wrangler warns / fails locally

Duplicate binding names are invalid. The working file currently fails local Wrangler use with “assigned to multiple bindings” style errors. Remote is healthy with a single binding.

### Why `environment: "production"` appears remotely

The Workers service model’s default environment for this Worker is named `"environment": "production"` (`/workers/services/kashmiriloom`). Dashboard/self-binding includes that environment selector. Local committed config omitted it; remote includes it. Both target the production Worker in practice for this account shape, but **remote is the authoritative shape**.

### Collateral damage from update-local

Wrangler’s array patch logic **appends** remote-shaped service entries instead of replacing. Result:

- Duplicate `WORKER_SELF_REFERENCE`
- **`ARGON2_HASHER` dropped from the working file** even though remote still has it

**Risk:** deploying the current working `wrangler.production.jsonc` would upload without `ARGON2_HASHER` and break password hashing that depends on that service binding.

---

## 5. Why sampling looked like 100% vs local 5%

### Actual remote value

All inspected remote surfaces report **`0.05` (5%)** for:

- top-level `head_sampling_rate`
- `logs.head_sampling_rate`
- `traces.head_sampling_rate` (traces `enabled: false`, but rate still 0.05)

### Why the deploy warning showed `1`

1. Committed local only set top-level `head_sampling_rate: 0.05`.
2. `normalizeObservability()` fills **missing nested objects** from defaults where nested `head_sampling_rate` defaults to **`1`**.
3. It does **not** inherit the top-level `0.05` into `logs` / `traces` when those keys are absent.
4. Diff polarity: `- 0.05` = remote, `+ 1` = **normalized local**, not “remote is 100%”.

So the user-facing “remote log/trace sampling is 100%” reading of the warning is **incorrect**. Remote is 5%. Local nested defaults temporarily looked like 100% during compare.

### After the patch

Working local nested rates were filled with remote `__old` values (`0.05`). That part of the working file is directionally correct; the services corruption is not.

---

## 6–8. Duplicate `maxAge` in Google OAuth callback cookie

### Warning (from terminal)

```text
Duplicate key "maxAge" in object literal
.open-next/server-functions/default/handler.mjs:3808:43249
... path:"/auth/callback/google",maxAge:600,maxAge:0 ...
```

### Application source (not OpenNext invention)

`lib/customers/cookie.ts`:

```ts
export function googleCookieOptions(nodeEnv: string | undefined) {
  return {
    httpOnly: true as const,
    secure: nodeEnv === "production",
    sameSite: "lax" as const,
    path: "/auth/callback/google",
    maxAge: GOOGLE_COOKIE_TTL_SECONDS, // 600
  };
}
```

`app/auth/callback/google/route.ts`:

```ts
function clearGoogleCookies(response: NextResponse) {
  const options = { ...googleCookieOptions(process.env.NODE_ENV), maxAge: 0 };
  // ...
}
```

Same pattern also exists in `app/(store)/auth-actions.ts` when clearing `GOOGLE_LINK_COOKIE` / customer cookie via spread + `maxAge: 0`.

### Transformation path

1. TypeScript object spread with override.
2. OpenNext/esbuild bundling **folds** the spread into one object literal.
3. Literal retains **both** `maxAge: 600` and `maxAge: 0` → esbuild `duplicate-object-key` warning.
4. OpenNext did not invent a second TTL; it faithfully compiled the source override pattern.

### Which value takes effect

In JavaScript object literals, **the last duplicate key wins**. Effective cookie option is **`maxAge: 0`** (clear/expire). The `600` property is dead in the emitted object but triggers the build warning. Browser clearing behavior remains correct for that code path.

---

## Risks

| Risk | Severity | Notes |
| --- | --- | --- |
| Deploying current **working** `wrangler.production.jsonc` | **High** | Missing `ARGON2_HASHER`; duplicate `WORKER_SELF_REFERENCE` |
| Deploying **committed HEAD** without `preview_urls: false` | **Medium** | Resolved local `preview_urls: true` would enable preview URLs remotely |
| Misreading Wrangler sampling diff as remote=100% | **Low/ops** | Could drive unnecessary dashboard edits; remote already 5% |
| Answering Wrangler “update local from remote” | **High** | Already corrupted local services array once |
| Duplicate `maxAge` warning | **Low** | Noise only; clear path still uses `0` |
| Leaving self-ref without `environment` | **Low** | Diff noise / future dashboard drift vs remote `production` |

---

## Recommended corrections (do **not** apply in this phase)

### A. Repair `wrangler.production.jsonc` (manual, later authorization)

Restore from `HEAD`, then set explicitly (single coherent file):

1. `"preview_urls": false` (keep workers.dev off + preview URLs off).
2. Observability nested rates so compare matches remote:

```jsonc
"observability": {
  "enabled": true,
  "head_sampling_rate": 0.05,
  "logs": { "enabled": true, "head_sampling_rate": 0.05 },
  "traces": { "enabled": false, "head_sampling_rate": 0.05 }
}
```

3. Services — **exactly one** of each, matching remote:

```jsonc
"services": [
  {
    "binding": "WORKER_SELF_REFERENCE",
    "service": "kashmiriloom",
    "environment": "production"
  },
  {
    "binding": "ARGON2_HASHER",
    "service": "kashmiriloom-argon2",
    "environment": "production"
  }
]
```

4. Keep existing D1 id `0b8ca84c-1d1e-4ed6-954e-fe49bac0da29` and name `kashmiriloom-tag-cache`.
5. **Do not** accept Wrangler “update local from remote” again; edit deliberately.
6. **Do not** deploy until separately authorized.

Until repaired, treat the working-tree file as **unsafe to deploy**. Prefer `git checkout -- wrangler.production.jsonc` (or equivalent restore) before any future edit session, then apply the explicit fields above.

### B. Source-level fix for duplicate `maxAge` (later code change)

Avoid spreading a helper that already contains `maxAge` when clearing:

```ts
function googleClearCookieOptions(nodeEnv: string | undefined) {
  const { maxAge: _ttl, ...rest } = googleCookieOptions(nodeEnv);
  return { ...rest, maxAge: 0 };
}
```

Use that in `clearGoogleCookies` and the Google link-clear path in `auth-actions.ts`. Optionally apply the same pattern to customer-cookie clear in `signOutAction` to prevent a similar warning there.

No OpenNext config change is required for this warning.

### C. Operational reading rule

When Wrangler prints a dashboard config diff:

- Remember **`-` = remote, `+` = local**.
- Nested observability defaults to **1** when omitted — compare nested keys, not only top-level `0.05`.
- Never auto-patch local from remote for this Worker; reconcile by hand against API evidence.

---

## What was not changed

- No deploy / versions upload
- No dashboard observability or subdomain edits
- No DNS / routes / custom domains
- No secret values printed
- No application or `.open-next` edits in this phase
- Only deliverable: this report

---

## Bottom line

Remote Worker config is coherent: preview URLs off, D1 id/name correct, self-ref + Argon2 with `environment: "production"`, sampling **5%**. The alarming “100% sampling” and much of the diff noise come from Wrangler local normalization and diff polarity. The working `wrangler.production.jsonc` was damaged by an interactive “update local from remote” answer (duplicate self-ref, lost Argon2 binding) and must not be deployed as-is. The `maxAge` warning is a source-level clear-cookie spread that should be fixed in app code later; runtime already uses `maxAge: 0`.
