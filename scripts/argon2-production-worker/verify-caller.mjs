/**
 * Ephemeral service-binding caller for Phase 3.7A verification only.
 * Not a permanent production Worker — used with `wrangler dev --remote`.
 */
export default {
  async fetch(request, env) {
    const hasher = env.ARGON2_HASHER;
    const secret = typeof env.ARGON2_SERVICE_SECRET === "string" ? env.ARGON2_SERVICE_SECRET.trim() : "";
    if (!hasher) {
      return Response.json({ ok: false, error: "binding-missing" }, { status: 500 });
    }

    const url = new URL(request.url);
    const mode = url.searchParams.get("mode") || "valid";

    let key = secret;
    if (mode === "missing-key") key = "";
    if (mode === "wrong-key") key = "x".repeat(Math.max(32, secret.length || 32));

    const targetPath = url.searchParams.get("path") || "/hash";
    let bodyText = await request.text();
    if (!bodyText && targetPath === "/hash") {
      bodyText = JSON.stringify({ password: "Phase37A-Synthetic-Password-9!" });
    }

    const headers = {
      "content-type": "application/json",
    };
    if (key) headers["x-argon2-service-key"] = key;

    const upstream = await hasher.fetch(
      new Request(`https://argon2-hasher.internal${targetPath}`, {
        method: "POST",
        headers,
        body: bodyText,
      }),
    );

    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") || "application/json",
        "x-verify-upstream-status": String(upstream.status),
      },
    });
  },
};
