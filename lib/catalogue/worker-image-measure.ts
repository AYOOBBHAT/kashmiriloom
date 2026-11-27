/**
 * OpenNext Cloudflare sets OPEN_NEXT_ORIGIN in workerd. Catalogue image
 * dimension probing (Cloudinary info / local fs) is optional and was observed
 * to dominate Worker CPU on shop routes. Skip unless explicitly re-enabled.
 */
export function shouldSkipCatalogueImageMeasure(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.ALLOW_WORKER_IMAGE_MEASURE?.trim() === "1") {
    return false;
  }
  return Boolean(env.OPEN_NEXT_ORIGIN?.trim());
}
