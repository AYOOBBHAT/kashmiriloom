import "server-only";

/** Opt-in stage timings/errors for preview customer auth. Never logs secrets. */
export function previewCustomerAuthMark(
  phase: string,
  started: number,
  extra: Record<string, string | number | boolean | undefined> = {},
): void {
  if (process.env.PREVIEW_AUTH_TIMING?.trim() !== "1") {
    return;
  }
  const payload: Record<string, string | number | boolean> = {
    phase,
    ms: Date.now() - started,
  };
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) {
      payload[key] = value;
    }
  }
  console.info(`preview-customer-auth ${JSON.stringify(payload)}`);
}

export function summarizeAuthError(error: unknown): { name: string; message: string } {
  if (!(error instanceof Error)) {
    return { name: "Unknown", message: String(error).slice(0, 160) };
  }
  return {
    name: error.name || "Error",
    message: error.message.slice(0, 200),
  };
}
