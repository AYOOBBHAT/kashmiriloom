import { receiveWebhook } from "@/lib/payments/service";

/**
 * Settlement / failure recording completes inside receiveWebhook.
 * Do not revalidatePath (Cloudflare hang risk) or expire the catalogue tag:
 * webhook settle does not change stock; stock was reserved at order create.
 * Duplicate events return early with duplicate:true and never reach callers' side effects.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const result = await receiveWebhook({
    rawBody,
    signature: request.headers.get("x-razorpay-signature") ?? "",
    eventId: request.headers.get("x-razorpay-event-id") ?? "",
  });
  return new Response(null, { status: result.status });
}
