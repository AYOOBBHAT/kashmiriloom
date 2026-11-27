import { connection } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { CUSTOMER_ARGON2ID, customerPasswordMatches, hashCustomerPassword } from "@/lib/customers/password";

/**
 * Preview-only Argon2id probe via the same password helpers as registration.
 * Gated by PREVIEW_STAGING_GUARD=1. Does not accept caller-supplied passwords.
 */
export async function GET(): Promise<Response> {
  await connection();
  if (process.env.PREVIEW_STAGING_GUARD?.trim() !== "1") {
    return Response.json({ ok: false, error: "forbidden" }, { status: 404 });
  }
  const password = "Aa1!preview-argon2-probe";
  const wallStarted = Date.now();
  let hasBinding = false;
  let hasSecret = false;
  try {
    const { env } = getCloudflareContext() as {
      env: { ARGON2_HASHER?: unknown; ARGON2_SERVICE_SECRET?: string };
    };
    hasBinding = Boolean(env.ARGON2_HASHER);
    hasSecret = Boolean(env.ARGON2_SERVICE_SECRET && env.ARGON2_SERVICE_SECRET.trim().length >= 32);
  } catch {
    // Not running under workerd / OpenNext request context.
  }
  try {
    const hashStarted = Date.now();
    const hash = await hashCustomerPassword(password);
    const hashMs = Date.now() - hashStarted;
    const verifyStarted = Date.now();
    const matches = await customerPasswordMatches(password, hash);
    const verifyMs = Date.now() - verifyStarted;
    return Response.json({
      ok: true,
      params: CUSTOMER_ARGON2ID,
      hashMs,
      verifyMs,
      wallMs: Date.now() - wallStarted,
      encodedPrefix: hash.slice(0, 40),
      matches,
      openNextOrigin: Boolean(process.env.OPEN_NEXT_ORIGIN?.trim()),
      argon2HasherBound: hasBinding,
      argon2ServiceSecretConfigured: hasSecret,
      runtime: "opennext-worker",
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Unknown";
    const message = error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240);
    return Response.json(
      {
        ok: false,
        params: CUSTOMER_ARGON2ID,
        wallMs: Date.now() - wallStarted,
        errorName: name,
        errorMessage: message,
        openNextOrigin: Boolean(process.env.OPEN_NEXT_ORIGIN?.trim()),
        argon2HasherBound: hasBinding,
        argon2ServiceSecretConfigured: hasSecret,
        runtime: "opennext-worker",
      },
      { status: 500 },
    );
  }
}
