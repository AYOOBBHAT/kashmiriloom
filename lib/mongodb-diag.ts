import "server-only";

/** Opt-in Mongo connection diagnostics for preview. Never logs URI, secrets, or PII. */
export function previewMongoMark(
  phase: string,
  extra: Record<string, string | number | boolean | undefined> = {},
): void {
  if (process.env.PREVIEW_MONGO_DIAG?.trim() !== "1") {
    return;
  }
  const payload: Record<string, string | number | boolean> = { phase };
  for (const [key, value] of Object.entries(extra)) {
    if (value !== undefined) {
      payload[key] = value;
    }
  }
  console.info(`preview-mongo ${JSON.stringify(payload)}`);
}
