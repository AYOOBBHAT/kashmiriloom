import "server-only";

/** Opt-in phase timings for preview Worker auth debugging. Never logs secrets. */
export function previewAuthMark(phase: string, started: number): void {
  if (process.env.PREVIEW_AUTH_TIMING?.trim() !== "1") {
    return;
  }
  console.info(`preview-auth phase=${phase} ms=${Date.now() - started}`);
}
