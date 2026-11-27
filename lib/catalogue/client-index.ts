import "server-only";

import { cacheLife, cacheTag, io } from "next/cache";
import type { CatalogueClientProduct } from "@/lib/catalogue/client-product";
import { PUBLIC_CATALOGUE_TAG } from "@/lib/catalogue/public-tag";
import {
  CatalogueAccessError,
  UNAVAILABLE_MESSAGE,
  redactSecrets,
} from "@/lib/catalogue-error";
import { categoryNameMap, labelForCategory } from "@/lib/categories/public";
import { withDatabaseRetry } from "@/lib/mongodb";
import { Product } from "@/lib/models/product";
import { isPaise } from "@/lib/money";
import { primaryOf } from "@/lib/products/gallery";
import { publicImage } from "@/lib/products/images";
import { MAX_PUBLIC_PRODUCTS } from "@/lib/shop";

const indexFields =
  "name slug description shortDescription category pricePaise images stockQuantity currency";

type IndexRecord = {
  name: string;
  slug: string;
  description: string;
  shortDescription?: string;
  category: string;
  pricePaise: number;
  images: { url: string; alt: string; primary?: boolean }[];
  stockQuantity: number;
  currency: string;
};

function toClientProduct(record: IndexRecord, names: Map<string, string>): CatalogueClientProduct | null {
  if (record.currency !== "INR" || !isPaise(record.pricePaise)) {
    return null;
  }
  if (!Number.isInteger(record.stockQuantity) || record.stockQuantity < 0) {
    return null;
  }
  const gallery = [];
  const seen = new Set<string>();
  for (const image of record.images ?? []) {
    if (!image?.url) {
      continue;
    }
    const safe = publicImage(image.url, image.alt ?? "", record.category);
    if (seen.has(safe.src)) {
      continue;
    }
    seen.add(safe.src);
    gallery.push({ ...safe, primary: image.primary === true });
  }
  if (gallery.length === 0) {
    gallery.push({ ...publicImage("", "", record.category), primary: true });
  }
  const lead = primaryOf(gallery) ?? gallery[0];
  const description =
    record.shortDescription?.trim() ||
    record.description.trim() ||
    record.name;
  return {
    slug: record.slug,
    name: record.name,
    description,
    categoryName: labelForCategory(record.category, names),
    pricePaise: record.pricePaise,
    image: lead?.src ?? publicImage("", "", record.category).src,
    imageAlt: lead?.alt ?? publicImage("", "", record.category).alt,
    available: record.stockQuantity > 0,
    stockQuantity: record.stockQuantity,
  };
}

/**
 * Lean header/bag/search index. Avoids full ProductDto fields and image
 * dimension probing used by shop/product pages.
 */
async function readClientIndex(): Promise<CatalogueClientProduct[]> {
  "use cache";
  cacheTag(PUBLIC_CATALOGUE_TAG);
  cacheLife("minutes");
  await io();
  const started = Date.now();
  try {
    const products = await withDatabaseRetry(async () => {
      const [names, docs] = await Promise.all([
        categoryNameMap(),
        Product.find({ active: true })
          .select(indexFields)
          .sort({ createdAt: 1, name: 1 })
          .limit(MAX_PUBLIC_PRODUCTS)
          .lean<IndexRecord[]>(),
      ]);
      return docs.flatMap((doc) => {
        const product = toClientProduct(doc, names);
        return product ? [product] : [];
      });
    });
    if (process.env.PREVIEW_CATALOGUE_DIAG?.trim() === "1") {
      console.info(
        `preview-catalogue client-index products=${products.length} ms=${Date.now() - started}`,
      );
    }
    return products;
  } catch (error) {
    if (error instanceof CatalogueAccessError) {
      throw error;
    }
    const detail = error instanceof Error ? error.message : "Unknown database error";
    console.error(`Catalogue client index failed: ${redactSecrets(detail)}`);
    throw new CatalogueAccessError("unavailable", UNAVAILABLE_MESSAGE);
  }
}

export function listCatalogueClientIndex(): Promise<CatalogueClientProduct[]> {
  return readClientIndex();
}
