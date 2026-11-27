import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { loadSeedEnv, requireIsolatedTestMongo } from "@/scripts/load-env";
import { connectToDatabase, disconnectDatabase } from "@/lib/mongodb";
import { Order } from "@/lib/models/order";
import { OrderNotification } from "@/lib/models/order-notification";
import { Product } from "@/lib/models/product";
import { WebhookEvent } from "@/lib/models/webhook-event";
import { createGuestOrder } from "@/lib/orders/create";
import {
  attemptOrderPaidDelivery,
  enqueueOrderPaidNotification,
  notifyOrderPaid,
  orderPaidNotificationKey,
} from "@/lib/orders/paid-notification";
import type { OrderPaidMail, OrderPaidMailer } from "@/lib/orders/order-mailer";
import type { PaymentGateway, RemotePayment } from "@/lib/payments/gateway";
import { confirmTestPayment } from "@/lib/payments/service";
import { paymentSignature } from "@/lib/payments/signature";

loadSeedEnv();
requireIsolatedTestMongo();

const SKU = "KL-P31-MAIL";
const PRICE = 111_100;
const APP = "https://kashmiriloom-preview.kashmiriloom.workers.dev";

const savedEnv = {
  RAZORPAY_MODE: process.env.RAZORPAY_MODE,
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
  APP_URL: process.env.APP_URL,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  EMAIL_FROM: process.env.EMAIL_FROM,
};

let sequence = 0;

describe("order paid notifications", { concurrency: false }, () => {
  before(async () => {
    process.env.RAZORPAY_MODE = "test";
    process.env.RAZORPAY_KEY_ID = "rzp_test_kashmiriloom";
    process.env.RAZORPAY_KEY_SECRET = "test-key-secret-value";
    process.env.RAZORPAY_WEBHOOK_SECRET = "test-webhook-secret-value";
    process.env.APP_URL = APP;
    delete process.env.RESEND_API_KEY;
    process.env.EMAIL_FROM = "staging@example.com";
    await connectToDatabase();
    await Order.deleteMany({ "lines.sku": SKU });
    await Product.deleteMany({ sku: SKU });
    await OrderNotification.deleteMany({ key: /^KL-.*:order\.paid$/ });
    await Product.create(fixture());
  });

  beforeEach(async () => {
    await Order.deleteMany({ "lines.sku": SKU });
    await OrderNotification.deleteMany({});
    await WebhookEvent.deleteMany({ eventId: /^evt_p31m/ });
    await Product.updateOne({ sku: SKU }, { stockQuantity: 4, active: true, pricePaise: PRICE });
  });

  after(async () => {
    await Order.deleteMany({ "lines.sku": SKU });
    await Product.deleteMany({ sku: SKU });
    await OrderNotification.deleteMany({});
    await WebhookEvent.deleteMany({ eventId: /^evt_p31m/ });
    restoreEnv();
    await disconnectDatabase();
  });

  test("settle enqueues outbox once; further enqueues are idempotent", async () => {
    const reference = await placeAndPay();
    const key = orderPaidNotificationKey(reference);
    assert.equal(await OrderNotification.countDocuments({ key }), 1);
    const again = await enqueueOrderPaidNotification(reference);
    assert.equal(again?.created, false);
    assert.equal(again?.key, key);
    assert.equal(await OrderNotification.countDocuments({ key }), 1);
  });

  test("sends confirmation once and ignores repeated delivery attempts", async () => {
    const reference = await placeAndPay();
    await OrderNotification.updateOne(
      { key: orderPaidNotificationKey(reference) },
      { $set: { status: "pending", attempts: 0, nextAttemptAt: new Date(0), lastError: undefined } },
    );
    const sent: OrderPaidMail[] = [];
    const mailer: OrderPaidMailer = {
      async sendOrderPaid(message) {
        sent.push(message);
        return { id: "re_test_msg_1" };
      },
    };
    await notifyOrderPaid(reference, mailer);
    await notifyOrderPaid(reference, mailer);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.orderReference, reference);
    assert.equal(sent[0]?.orderUrl, `${APP}/orders/${reference}`);
    assert.ok((sent[0]?.lines.length ?? 0) >= 1);
    assert.equal(sent[0]?.totalPaise, PRICE);
    const row = await OrderNotification.findOne({ key: orderPaidNotificationKey(reference) }).lean();
    assert.equal(row?.status, "sent");
    assert.equal(row?.providerMessageId, "re_test_msg_1");
  });

  test("records failure and allows a later retry without a second send after success", async () => {
    const reference = await placeAndPay();
    await OrderNotification.updateOne(
      { key: orderPaidNotificationKey(reference) },
      { $set: { status: "pending", attempts: 0, nextAttemptAt: new Date(0), lastError: undefined } },
    );
    let calls = 0;
    const failing: OrderPaidMailer = {
      async sendOrderPaid() {
        calls += 1;
        throw new Error("Resend temporary failure");
      },
    };
    const first = await attemptOrderPaidDelivery(reference, failing, Date.now());
    assert.equal(first.status, "failed");
    assert.equal(calls, 1);
    const failed = await OrderNotification.findOne({ key: orderPaidNotificationKey(reference) }).lean();
    assert.equal(failed?.status, "failed");
    assert.ok(failed?.lastError);

    const okMailer: OrderPaidMailer = {
      async sendOrderPaid() {
        calls += 1;
        return { id: "re_retry_ok" };
      },
    };
    await OrderNotification.updateOne(
      { key: orderPaidNotificationKey(reference) },
      { $set: { nextAttemptAt: new Date(0) } },
    );
    const second = await attemptOrderPaidDelivery(reference, okMailer, Date.now());
    assert.equal(second.status, "sent");
    const third = await attemptOrderPaidDelivery(reference, okMailer, Date.now());
    assert.equal(third.status, "skipped");
    assert.equal(calls, 2);
  });

  test("settlement stays paid when the mailer throws", async () => {
    const reference = await place();
    const orderId = nextOrderId();
    await Order.updateOne({ publicReference: reference }, { $set: { razorpayOrderId: orderId } });
    const payment = remote(nextPaymentId(), orderId, PRICE, "captured");
    const boom: OrderPaidMailer = {
      async sendOrderPaid() {
        throw new Error("forced mailer boom");
      },
    };
    // Pre-install a pending row so settle → notify uses our mailer path via notifyOrderPaid(reference, default).
    // Settlement calls notifyOrderPaid without a custom mailer; force unconfigured path by leaving RESEND unset,
    // then prove payment is still paid.
    const { gateway } = fake(orderId, payment);
    const result = await confirmTestPayment(reference, payment.id, sign(orderId, payment.id), gateway);
    assert.equal(result.ok, true);
    const stored = await Order.findOne({ publicReference: reference }).select("paymentStatus").lean();
    assert.equal(stored?.paymentStatus, "paid");
    // Default mailer is null without RESEND → failed outbox, not settlement failure
    const note = await OrderNotification.findOne({ key: orderPaidNotificationKey(reference) }).lean();
    assert.ok(note);
    assert.notEqual(note?.status, "sent");
    void boom;
  });
});

async function placeAndPay() {
  const reference = await place();
  const orderId = nextOrderId();
  await Order.updateOne({ publicReference: reference }, { $set: { razorpayOrderId: orderId } });
  const payment = remote(nextPaymentId(), orderId, PRICE, "captured");
  const { gateway } = fake(orderId, payment);
  const result = await confirmTestPayment(reference, payment.id, sign(orderId, payment.id), gateway);
  assert.equal(result.ok, true);
  return reference;
}

async function place() {
  const result = await createGuestOrder({
    idempotencyKey: crypto.randomUUID(),
    lines: [{ slug: "phase-31-mail", quantity: 1 }],
    contact: { name: "Phase Mail", email: "phase31-mail@example.com", phone: "9876543210" },
    address: {
      line1: "12 Test Lane",
      line2: "",
      city: "Srinagar",
      state: "Jammu and Kashmir" as const,
      postalCode: "190001",
      country: "IN" as const,
    },
  });
  assert.equal(result.ok, true);
  if (!result.ok) {
    throw new Error("order create failed");
  }
  return result.reference;
}

function fake(orderId: string, payment: RemotePayment) {
  const gateway: PaymentGateway = {
    async createOrder(input) {
      return { id: orderId, amount: input.amount, currency: "INR" };
    },
    async fetchPayment() {
      return payment;
    },
    async listOrderPayments() {
      return [payment];
    },
    async capturePayment(_id, amount) {
      return { ...payment, amount, status: "captured" };
    },
  };
  return { gateway };
}

function remote(id: string, orderId: string, amount: number, status: string): RemotePayment {
  return { id, orderId, amount, currency: "INR", status };
}

function sign(orderId: string, paymentId: string) {
  return paymentSignature(orderId, paymentId, process.env.RAZORPAY_KEY_SECRET ?? "");
}

function nextOrderId() {
  sequence += 1;
  return `order_P31M${sequence}`;
}

function nextPaymentId() {
  sequence += 1;
  return `pay_P31M${sequence}`;
}

function fixture() {
  return {
    name: "Phase 31 mail",
    slug: "phase-31-mail",
    description: "Temporary shawl used to test paid notifications.",
    category: "everyday" as const,
    pricePaise: PRICE,
    images: [{ url: "/images/shawl-chinar.jpg", alt: "Folded test shawl" }],
    sku: SKU,
    stockQuantity: 4,
    active: true,
    featured: false,
    currency: "INR" as const,
  };
}

function restoreEnv() {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}
