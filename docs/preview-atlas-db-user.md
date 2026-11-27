# Preview Atlas database user (Phase 2)

Goal: a MongoDB Atlas user that can use **only** `kashmiriloom-preview`
(`readWrite`), so production `kashmiriloom` is denied by Atlas privileges,
not only by the app `PREVIEW_STAGING_GUARD`.

## Atlas UI steps

1. Open [MongoDB Atlas](https://cloud.mongodb.com/) → your project → **Database Access**.
2. Click **Add New Database User**.
3. Authentication: **Password**.
4. Username: `kashmiriloom_preview_rw` (or similar). Autogenerate a strong password; store it in a password manager (not git).
5. Under **Database User Privileges**, choose **Specific Privileges** (or “Built-in Role” → clear defaults and add specific privilege):
   - Privilege / Role: `readWrite`
   - Database: `kashmiriloom-preview`
6. Do **not** grant `readWriteAnyDatabase`, `atlasAdmin`, or any role on `kashmiriloom`.
7. Optional: restrict the user to the preview cluster only (**Restrict Access to Specific Clusters**).
8. Network Access: ensure the Cloudflare Worker egress / `0.0.0.0/0` (or your Atlas-allowed Worker IPs) can connect.
9. Save the user.

## Connection string shape

```text
mongodb+srv://kashmiriloom_preview_rw:PASSWORD@cluster0.erxnkyb.mongodb.net/kashmiriloom-preview?retryWrites=true&w=majority
```

Set this as the preview Worker `MONGODB_URI` secret and in local `.dev.vars`.
Keep `PREVIEW_STAGING_GUARD=1`.

## Verification checklist

1. Connect with the new URI → `listCollections` / catalogue read on `kashmiriloom-preview` succeeds.
2. Same credentials with database name rewritten to `kashmiriloom` → Atlas returns authorization error (`not authorized` / similar). That is DB-level denial.
3. Preview Worker catalogue routes still return HTML 200.
4. App guard still enabled: if URI somehow points at `kashmiriloom` with `PREVIEW_STAGING_GUARD=1`, the Worker refuses before querying.

## Atlas Admin API (optional automation)

Requires project API keys with **Project Database Access Admin**:

`POST /api/atlas/v2/groups/{groupId}/databaseUsers`

Body shape:

```json
{
  "databaseName": "admin",
  "username": "kashmiriloom_preview_rw",
  "password": "REPLACE",
  "roles": [{ "databaseName": "kashmiriloom-preview", "roleName": "readWrite" }]
}
```

This repo does not store Atlas Admin API keys.
