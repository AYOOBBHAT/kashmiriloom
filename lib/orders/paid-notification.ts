import "server-only";

import { redactSecrets } from "@/lib/catalogue-error";
import { readAppUrl } from "@/lib/customers/config";
import { normalizeEmail } from "@/lib/customers/email";
import { connectToDatabase } from "@/lib/mongodb";
import { Order } from "@/lib/models/order";
import { OrderNotification } from "@/lib/models/order-notification";
import { isPublicReference } from "@/lib/orders/reference";
import { createOrderPaidMailer, type OrderPaidMailer } from "@/lib/orders/order-mailer";

const TYPE = "order.paid" as const;
const MAX_ATTEMPTS = 8;
const RETRY_MS = 15 * 60 * 1000;

export function orderPaidNotificationKey(reference: string): string {
  return `${reference}:${TYPE}`;
}

/**
 * Persist an outbox row for a paid order, then attempt delivery.
 * Never throws to the caller — payment settlement must not depend on email.
 */
export async function notifyOrderPaid(
  reference: string,
  mailer: OrderPaidMailer | null = createOrderPaidMailer(),
): Promise<void> {
  try {
    await enqueueOrderPaidNotification(reference);
  } catch (error) {
    logNotifyError(reference, error);
    return;
  }
  try {
    await attemptOrderPaidDelivery(reference, mailer);
  } catch (error) {
    logNotifyError(reference, error);
  }
}

/** Create the outbox row if missing. Idempotent under unique key. */
export async function enqueueOrderPaidNotification(reference: string): Promise<{ key: string; created: boolean } | null> {
  if (!isPublicReference(reference)) {
    return null;
  }
  await connectToDatabase();
  const order = await Order.findOne({ publicReference: reference, paymentStatus: "paid" })
    .select("publicReference")
    .lean<{ publicReference: string } | null>();
  if (!order) {
    return null;
  }
  const key = orderPaidNotificationKey(reference);
  try {
    await OrderNotification.create({
      key,
      type: TYPE,
      publicReference: reference,
      status: "pending",
      attempts: 0,
      nextAttemptAt: new Date(),
    });
    return { key, created: true };
  } catch (error) {
    if (isDuplicateKey(error)) {
      return { key, created: false };
    }
    throw error;
  }
}

/**
 * Send one pending/failed notification when due.
 * Safe to call repeatedly (webhook duplicates, retries).
 */
export async function attemptOrderPaidDelivery(
  reference: string,
  mailer: OrderPaidMailer | null = createOrderPaidMailer(),
  now = Date.now(),
): Promise<{ status: "sent" | "skipped" | "failed" | "unconfigured" }> {
  if (!isPublicReference(reference)) {
    return { status: "skipped" };
  }
  await connectToDatabase();
  const key = orderPaidNotificationKey(reference);
  const row = await OrderNotification.findOne({ key }).lean<{
    status: string;
    attempts: number;
    nextAttemptAt?: Date;
  } | null>();
  if (!row) {
    return { status: "skipped" };
  }
  if (row.status === "sent") {
    return { status: "skipped" };
  }
  if (row.attempts >= MAX_ATTEMPTS) {
    return { status: "failed" };
  }
  if (row.nextAttemptAt && row.nextAttemptAt.getTime() > now) {
    return { status: "skipped" };
  }

  const order = await Order.findOne({ publicReference: reference, paymentStatus: "paid" })
    .select("publicReference contact.name contact.email lines.name lines.quantity lines.unitPricePaise totalPaise")
    .lean<{
      publicReference: string;
      contact: { name: string; email: string };
      lines: Array<{ name: string; quantity: number; unitPricePaise: number }>;
      totalPaise: number;
    } | null>();
  if (!order) {
    await OrderNotification.updateOne(
      { key, status: { $ne: "sent" } },
      {
        $set: {
          status: "failed",
          lastError: "paid-order-missing",
          nextAttemptAt: new Date(now + RETRY_MS),
        },
        $inc: { attempts: 1 },
      },
    );
    return { status: "failed" };
  }

  const to = normalizeEmail(order.contact.email);
  const appUrl = readAppUrl();
  if (!to || !appUrl) {
    await OrderNotification.updateOne(
      { key, status: { $ne: "sent" } },
      {
        $set: {
          status: "failed",
          lastError: !to ? "invalid-recipient" : "app-url-missing",
          nextAttemptAt: new Date(now + RETRY_MS),
        },
        $inc: { attempts: 1 },
      },
    );
    return { status: "failed" };
  }
  if (!mailer) {
    await OrderNotification.updateOne(
      { key, status: { $ne: "sent" } },
      {
        $set: {
          status: "failed",
          lastError: "mailer-unconfigured",
          nextAttemptAt: new Date(now + RETRY_MS),
        },
        $inc: { attempts: 1 },
      },
    );
    return { status: "unconfigured" };
  }

  try {
    const sent = await mailer.sendOrderPaid({
      to,
      customerName: order.contact.name.slice(0, 80),
      orderReference: order.publicReference,
      orderUrl: `${appUrl}/orders/${order.publicReference}`,
      lines: order.lines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise,
      })),
      totalPaise: order.totalPaise,
    });
    await OrderNotification.updateOne(
      { key, status: { $ne: "sent" } },
      {
        $set: {
          status: "sent",
          sentAt: new Date(now),
          providerMessageId: sent.id ?? undefined,
          lastError: undefined,
          nextAttemptAt: undefined,
        },
        $inc: { attempts: 1 },
      },
    );
    return { status: "sent" };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "send-failed";
    await OrderNotification.updateOne(
      { key, status: { $ne: "sent" } },
      {
        $set: {
          status: "failed",
          lastError: redactSecrets(detail).slice(0, 200),
          nextAttemptAt: new Date(now + RETRY_MS),
        },
        $inc: { attempts: 1 },
      },
    );
    logNotifyError(reference, error);
    return { status: "failed" };
  }
}

/** Retry failed/pending rows that are due (ops / staging scripts). */
export async function retryDueOrderPaidNotifications(
  limit = 20,
  mailer: OrderPaidMailer | null = createOrderPaidMailer(),
  now = Date.now(),
): Promise<number> {
  await connectToDatabase();
  const due = await OrderNotification.find({
    type: TYPE,
    status: { $in: ["pending", "failed"] },
    attempts: { $lt: MAX_ATTEMPTS },
    $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: { $lte: new Date(now) } }],
  })
    .select("publicReference")
    .limit(Math.min(50, Math.max(1, limit)))
    .lean<Array<{ publicReference: string }>>();
  let handled = 0;
  for (const row of due) {
    await attemptOrderPaidDelivery(row.publicReference, mailer, now);
    handled += 1;
  }
  return handled;
}

function isDuplicateKey(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
}

function logNotifyError(reference: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : "Unknown notification error";
  console.error(`Order paid notification failed for ${reference}: ${redactSecrets(detail)}`);
}
