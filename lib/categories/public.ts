import "server-only";

import { cacheLife, cacheTag, io } from "next/cache";
import { fallbackCategoryName, seedCategories } from "@/lib/categories/defaults";
import { PUBLIC_CATALOGUE_TAG } from "@/lib/catalogue/public-tag";
import { loadCategoryNames } from "@/lib/categories/names";
import { isSlug } from "@/lib/catalogue/slug";
import {
  CatalogueAccessError,
  UNAVAILABLE_MESSAGE,
  redactSecrets,
} from "@/lib/catalogue-error";
import { connectToDatabase } from "@/lib/mongodb";
import { Category } from "@/lib/models/category";
import { measureImages } from "@/lib/catalogue/measure-image";
import { publicImage } from "@/lib/products/images";

export type PublicCategory = {
  slug: string;
  name: string;
  description: string;
  image: string;
  imageAlt: string;
  imageWidth: number | null;
  imageHeight: number | null;
  displayOrder: number;
};

type CategoryRoute =
  | { kind: "active"; category: PublicCategory }
  | { kind: "redirect"; slug: string }
  | { kind: "fallback"; category: PublicCategory }
  | { kind: "missing" };

function fallbackList(): PublicCategory[] {
  return seedCategories.map((category) => ({
    slug: category.slug,
    name: category.name,
    description: category.description,
    image: category.imageUrl,
    imageAlt: category.imageAlt,
    imageWidth: null,
    imageHeight: null,
    displayOrder: category.displayOrder,
  }));
}

function toPublic(record: {
  slug: string;
  name: string;
  description: string;
  imageUrl?: string;
  imageAlt?: string;
  displayOrder: number;
}): PublicCategory {
  const image = publicImage(record.imageUrl ?? "", record.imageAlt ?? "", record.slug);
  return {
    slug: record.slug,
    name: record.name,
    description: record.description,
    image: image.src,
    imageAlt: image.alt,
    imageWidth: null,
    imageHeight: null,
    displayOrder: record.displayOrder,
  };
}

async function withImageSizes(categories: PublicCategory[]): Promise<PublicCategory[]> {
  const sizes = await measureImages(categories.map((category) => category.image));
  return categories.map((category, index) => {
    const size = sizes[index];
    return size ? { ...category, imageWidth: size.width, imageHeight: size.height } : category;
  });
}

async function readCategories(): Promise<{ stored: boolean; active: PublicCategory[] }> {
  "use cache";
  cacheTag(PUBLIC_CATALOGUE_TAG);
  cacheLife("minutes");
  await io();
  try {
    await connectToDatabase();
    const docs = await Category.find({ active: true })
      .select("slug name description imageUrl imageAlt displayOrder")
      .sort({ displayOrder: 1, name: 1 })
      .limit(100)
      .lean<
        Array<{
          slug: string;
          name: string;
          description: string;
          imageUrl?: string;
          imageAlt?: string;
          displayOrder: number;
        }>
      >();
    if (docs.length > 0) {
      return { stored: true, active: await withImageSizes(docs.map(toPublic)) };
    }
    const count = await Category.countDocuments({});
    if (count === 0) {
      return { stored: false, active: await withImageSizes(fallbackList()) };
    }
    return { stored: true, active: [] };
  } catch (error) {
    if (error instanceof CatalogueAccessError) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : "Unknown database error";
    console.error(`Category query failed: ${redactSecrets(detail)}`);
    throw new CatalogueAccessError("unavailable", UNAVAILABLE_MESSAGE);
  }
}

export async function listPublicCategories(): Promise<PublicCategory[]> {
  const result = await readCategories();
  return result.active;
}

export type NavCategory = {
  slug: string;
  name: string;
};

/**
 * Header/footer navigation only. Skips description, images, and measureImages.
 * Still tagged with PUBLIC_CATALOGUE_TAG so admin updates invalidate it.
 */
async function readNavCategories(): Promise<NavCategory[]> {
  "use cache";
  cacheTag(PUBLIC_CATALOGUE_TAG);
  cacheLife("minutes");
  await io();
  const started = Date.now();
  try {
    await connectToDatabase();
    const docs = await Category.find({ active: true })
      .select("slug name")
      .sort({ displayOrder: 1, name: 1 })
      .limit(100)
      .lean<Array<{ slug: string; name: string }>>();
    if (docs.length > 0) {
      if (process.env.PREVIEW_CATALOGUE_DIAG?.trim() === "1") {
        console.info(`preview-catalogue nav-categories count=${docs.length} ms=${Date.now() - started}`);
      }
      return docs.map((category) => ({ slug: category.slug, name: category.name }));
    }
    const count = await Category.countDocuments({});
    if (count === 0) {
      return seedCategories.map((category) => ({ slug: category.slug, name: category.name }));
    }
    return [];
  } catch (error) {
    if (error instanceof CatalogueAccessError) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : "Unknown database error";
    console.error(`Nav category query failed: ${redactSecrets(detail)}`);
    throw new CatalogueAccessError("unavailable", UNAVAILABLE_MESSAGE);
  }
}

export function listNavCategories(): Promise<NavCategory[]> {
  return readNavCategories();
}

export async function categoryNameMap(): Promise<Map<string, string>> {
  await io();
  return loadCategoryNames();
}

export function labelForCategory(slug: string, names?: Map<string, string>): string {
  return names?.get(slug) ?? fallbackCategoryName(slug);
}

export async function resolveCategoryRoute(slug: string): Promise<CategoryRoute> {
  "use cache";
  cacheTag(PUBLIC_CATALOGUE_TAG);
  cacheLife("minutes");
  if (!isSlug(slug)) {
    return { kind: "missing" };
  }
  await io();
  try {
    await connectToDatabase();
    const [count, current] = await Promise.all([
      Category.countDocuments({}),
      Category.findOne({ slug })
        .select("slug name description imageUrl imageAlt displayOrder active")
        .lean<{
          slug: string;
          name: string;
          description: string;
          imageUrl?: string;
          imageAlt?: string;
          displayOrder: number;
          active: boolean;
        } | null>(),
    ]);
    if (count === 0) {
      const fallback = fallbackList().find((category) => category.slug === slug);
      if (!fallback) {
        return { kind: "missing" };
      }
      const [category] = await withImageSizes([fallback]);
      return { kind: "fallback", category: category ?? fallback };
    }
    if (current?.active) {
      const [category] = await withImageSizes([toPublic(current)]);
      return { kind: "active", category: category ?? toPublic(current) };
    }
    if (current) {
      return { kind: "missing" };
    }
    const moved = await Category.findOne({ previousSlugs: slug, active: true }).select("slug").lean<{ slug: string } | null>();
    if (moved && moved.slug !== slug) {
      return { kind: "redirect", slug: moved.slug };
    }
    return { kind: "missing" };
  } catch (error) {
    if (error instanceof CatalogueAccessError) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : "Unknown database error";
    console.error(`Category query failed: ${redactSecrets(detail)}`);
    throw new CatalogueAccessError("unavailable", UNAVAILABLE_MESSAGE);
  }
}
