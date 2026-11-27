import { revalidatePath, revalidateTag } from "next/cache";
import { connection } from "next/server";
import { PUBLIC_CATALOGUE_TAG } from "@/lib/catalogue/public-tag";
import { connectToDatabase } from "@/lib/mongodb";
import { Product } from "@/lib/models/product";

const PRODUCT_ID = "6ad84e7cd6e0594cb5ded5df";
const MODES = new Set(["none", "tag", "paths", "full"]);
const MARKER_IN_NAME = /\s*\[[pP](?:31|2[fF])[^\]]*\]\s*/g;

/**
 * Preview-only: mutate one staging product then run a chosen invalidation mode.
 * Isolates Cache Components / path revalidation hangs from Server Action form IDs.
 * Gated by PREVIEW_STAGING_GUARD=1. Staging DB only.
 *
 * Mutates `name` (rendered on /shop, product detail, and collection cards).
 */
export async function POST(request: Request): Promise<Response> {
  await connection();
  if (process.env.PREVIEW_STAGING_GUARD?.trim() !== "1") {
    return Response.json({ ok: false, error: "forbidden" }, { status: 404 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    mode?: string;
    marker?: string;
    restore?: boolean;
  };
  const mode = String(body.mode || process.env.PHASE2F_INVALIDATION_MODE || "full")
    .trim()
    .toLowerCase();
  if (!MODES.has(mode)) {
    return Response.json({ ok: false, error: "bad_mode" }, { status: 400 });
  }
  const marker = String(body.marker || `p2f-api-${Date.now().toString(36)}`).slice(0, 40);
  const restore = body.restore === true;

  const wallStarted = Date.now();
  await connectToDatabase();
  const existing = await Product.findById(PRODUCT_ID)
    .select("slug category collectionSlugs name status active")
    .lean<{
      slug?: string;
      category?: string;
      collectionSlugs?: string[];
      name?: string;
      status?: string;
      active?: boolean;
    } | null>();
  if (!existing?.slug || !existing.category || !existing.name) {
    return Response.json({ ok: false, error: "product_missing" }, { status: 404 });
  }

  const baseName = String(existing.name).replace(MARKER_IN_NAME, " ").replace(/\s+/g, " ").trim() || existing.name;
  const name = restore
    ? baseName.slice(0, 120)
    : `${baseName} [${marker}]`.slice(0, 120);
  const writeStarted = Date.now();
  await Product.updateOne(
    { _id: PRODUCT_ID },
    { $set: { name, status: "active", active: true, updatedAt: new Date() } },
  );
  const writeMs = Date.now() - writeStarted;

  const invStarted = Date.now();
  // Route Handlers cannot call updateTag (Server Actions only). Use revalidateTag
  // for experiment B / full. Admin saveProduct still uses updateTag via expirePublicCatalogue.
  if (mode === "tag" || mode === "full") {
    revalidateTag(PUBLIC_CATALOGUE_TAG, "max");
  }
  if (mode === "paths" || mode === "full") {
    revalidatePath("/shop");
    revalidatePath(`/products/${existing.slug}`);
    revalidatePath(`/collections/${existing.category}`);
    for (const extra of existing.collectionSlugs || []) {
      if (extra && extra !== existing.category) {
        revalidatePath(`/collections/${extra}`);
      }
    }
  }
  const invalidationMs = Date.now() - invStarted;

  return Response.json({
    ok: true,
    mode,
    marker: restore ? null : marker,
    restore,
    name,
    baseName,
    slug: existing.slug,
    category: existing.category,
    writeMs,
    invalidationMs,
    wallMs: Date.now() - wallStarted,
    phase2fVar: process.env.PHASE2F_INVALIDATION_MODE ?? null,
  });
}
