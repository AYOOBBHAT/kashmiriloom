"use server";

import { expirePublicCatalogue } from "@/lib/catalogue/public-cache";
import { redirect } from "next/navigation";
import { CatalogueAccessError } from "@/lib/catalogue-error";
import { updateOrderFulfilment } from "@/lib/orders/admin";
import { isPublicReference } from "@/lib/orders/reference";
import { AdminAccessError } from "@/lib/products/admin-repository";

export type FulfilmentFormState = { message: string };

export async function saveFulfilment(
  reference: string,
  _previous: FulfilmentFormState,
  formData: FormData,
): Promise<FulfilmentFormState> {
  if (!isPublicReference(reference)) {
    return { message: "That order is not in the desk." };
  }
  try {
    const result = await updateOrderFulfilment(reference, formData.get("fulfilmentStatus"));
    if (!result.ok) {
      return { message: result.message };
    }
    // Cancel restores stock into catalogue-tagged caches; other statuses are harmless SWR.
    // Admin order pages are dynamic — no revalidatePath (Cloudflare hang risk).
    expirePublicCatalogue();
    return { message: "Fulfilment saved." };
  } catch (error) {
    if (error instanceof AdminAccessError) {
      redirect("/admin/login");
    }
    if (error instanceof CatalogueAccessError) {
      return { message: error.message };
    }
    throw error;
  }
}
