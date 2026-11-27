import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { CUSTOMER_ARGON2ID } from "@/lib/customers/password-params";

type HasherEnv = {
  ARGON2_HASHER?: { fetch: typeof fetch };
  ARGON2_SERVICE_SECRET?: string;
};

async function hasherFetch(path: string, body: Record<string, string>): Promise<Response> {
  const { env } = getCloudflareContext() as { env: HasherEnv };
  const binding = env.ARGON2_HASHER;
  if (!binding) {
    throw new Error("ARGON2_HASHER service binding is not configured on this Worker.");
  }
  const serviceKey = env.ARGON2_SERVICE_SECRET?.trim() ?? "";
  if (serviceKey.length < 32) {
    throw new Error("ARGON2_SERVICE_SECRET is not configured on this Worker.");
  }
  return binding.fetch(new Request(`https://argon2-hasher.internal${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-argon2-service-key": serviceKey,
    },
    body: JSON.stringify(body),
    // Bound Worker CPU; fail closed rather than hang customer auth.
    signal: AbortSignal.timeout(8_000),
  }));
}

export async function hashCustomerPasswordWorkers(password: string): Promise<string> {
  const response = await hasherFetch("/hash", { password });
  const payload = (await response.json()) as { ok?: boolean; hash?: string; errorName?: string; errorMessage?: string };
  if (!response.ok || !payload.ok || typeof payload.hash !== "string" || !payload.hash.startsWith("$argon2id$")) {
    throw new Error(payload.errorMessage || payload.errorName || "Workers Argon2id hash failed");
  }
  // Guard that the remote hasher did not silently change parameters.
  if (!payload.hash.includes(`m=${CUSTOMER_ARGON2ID.memorySize},t=${CUSTOMER_ARGON2ID.iterations},p=${CUSTOMER_ARGON2ID.parallelism}`)) {
    throw new Error("Workers Argon2id hash parameters do not match production settings");
  }
  return payload.hash;
}

export async function customerPasswordMatchesWorkers(
  password: string,
  passwordHash: string | undefined,
): Promise<boolean> {
  if (!passwordHash) {
    await hashCustomerPasswordWorkers("customer-password-placeholder");
    return false;
  }
  try {
    const response = await hasherFetch("/verify", { password, hash: passwordHash });
    const payload = (await response.json()) as { ok?: boolean; matches?: boolean };
    return Boolean(payload.ok && payload.matches && passwordHash.startsWith("$argon2id$"));
  } catch {
    return false;
  }
}
