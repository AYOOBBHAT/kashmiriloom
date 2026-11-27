"use server";

import { expirePublicCatalogue } from "@/lib/catalogue/public-cache";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { clientAddress } from "@/lib/auth/rate-limit";
import { getCurrentCustomer } from "@/lib/customers/current";
import { createGuestOrder } from "@/lib/orders/create";
import { orderSubmitAllowed } from "@/lib/orders/submit-limit";
import { ORDER_VIEW_COOKIE, orderViewCookieOptions, packViewCookie } from "@/lib/orders/view-cookie";
import type { CheckoutFields } from "@/lib/orders/validate";

export type PlaceOrderState = {
  message: string;
  fields: CheckoutFields;
  reference: string;
  code: string;
};

export async function placeOrder(
  _previous: PlaceOrderState,
  formData: FormData,
): Promise<PlaceOrderState> {
  await connection();
  const addressKey = clientAddress(await headers());
  if (!(await orderSubmitAllowed(addressKey))) {
    return {
      message: "Please wait a few minutes before placing another order.",
      fields: {},
      reference: "",
      code: "unavailable",
    };
  }

  const slugs = formData.getAll("slug");
  const quantities = formData.getAll("quantity");
  const customer = await getCurrentCustomer();
  const result = await createGuestOrder({
    idempotencyKey: formData.get("idempotencyKey"),
    lines: slugs.map((slug, index) => ({ slug, quantity: quantities[index] })),
    contact: {
      name: formData.get("name"),
      email: formData.get("email"),
      phone: formData.get("phone"),
    },
    address: {
      line1: formData.get("line1"),
      line2: formData.get("line2"),
      city: formData.get("city"),
      state: formData.get("state"),
      postalCode: formData.get("postalCode"),
      country: "IN",
    },
  }, { customerId: customer?.id });

  if (!result.ok) {
    return { message: result.message, fields: result.fields, reference: "", code: result.code };
  }

  const jar = await cookies();
  jar.set(
    ORDER_VIEW_COOKIE,
    packViewCookie(result.reference, result.viewToken),
    orderViewCookieOptions(process.env.NODE_ENV),
  );
  // Stock reserved — expire catalogue "use cache" via tag only (no revalidatePath).
  expirePublicCatalogue();

  return { message: "", fields: {}, reference: result.reference, code: "" };
}
