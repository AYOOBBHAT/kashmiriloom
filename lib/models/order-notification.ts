import "server-only";

import mongoose, { type Model, Schema } from "mongoose";

export const ORDER_NOTIFICATION_TYPES = ["order.paid"] as const;
export type OrderNotificationType = (typeof ORDER_NOTIFICATION_TYPES)[number];

export const ORDER_NOTIFICATION_STATUSES = ["pending", "sent", "failed"] as const;
export type OrderNotificationStatus = (typeof ORDER_NOTIFICATION_STATUSES)[number];

export interface OrderNotificationAttrs {
  /** Unique idempotency key, e.g. `KL-…:order.paid`. */
  key: string;
  type: OrderNotificationType;
  publicReference: string;
  status: OrderNotificationStatus;
  attempts: number;
  lastError?: string;
  providerMessageId?: string;
  sentAt?: Date;
  nextAttemptAt?: Date;
}

const orderNotificationSchema = new Schema<OrderNotificationAttrs>(
  {
    key: { type: String, required: true, unique: true, trim: true, maxlength: 64 },
    type: { type: String, required: true, enum: ORDER_NOTIFICATION_TYPES },
    publicReference: { type: String, required: true, trim: true, maxlength: 24 },
    status: { type: String, required: true, enum: ORDER_NOTIFICATION_STATUSES, default: "pending" },
    attempts: { type: Number, required: true, min: 0, max: 20, default: 0 },
    lastError: { type: String, trim: true, maxlength: 200 },
    providerMessageId: { type: String, trim: true, maxlength: 120 },
    sentAt: { type: Date },
    nextAttemptAt: { type: Date },
  },
  { timestamps: true },
);

orderNotificationSchema.index({ publicReference: 1, type: 1 }, { unique: true });
orderNotificationSchema.index({ status: 1, nextAttemptAt: 1 });

export const OrderNotification: Model<OrderNotificationAttrs> =
  (mongoose.models.OrderNotification as Model<OrderNotificationAttrs> | undefined) ??
  mongoose.model<OrderNotificationAttrs>("OrderNotification", orderNotificationSchema);
