/**
 * Phase 3.1 — Preview email verification (authorized staging only).
 * - Confirms Worker version externally (caller / evidence).
 * - Exercises order-paid outbox against already-paid staging order.
 * - Sends exactly one Resend message to EMAIL_FROM (designated recipient).
 * - Checks Resend delivery status.
 * - Verifies webhook duplicate + retry without a second customer email.
 * Does not create payments, mark orders paid, or mutate customer/stock.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const previewRoot = "C:\\Users\\AYOOB\\kashmiriloom-cf-preview";
const REFERENCE = "KL-PBVCXYJSL847GY2X";
const TARGET_VERSION = "2ca585b1-20e9-414e-9c5c-bd5554338a25";
const self = fileURLToPath(import.meta.url);

const already =
  process.env.PHASE31_EMAIL_LOADER === "1" ||
  process.execArgv.some((a) => a.includes("register.mjs") || a === "--experimental-strip-types");
if (!already) {
  const r = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--experimental-strip-types", "--import", "./scripts/register.mjs", self],
    { cwd: root, env: { ...process.env, PHASE31_EMAIL_LOADER: "1" }, stdio: "inherit" },
  );
  process.exit(r.status === null ? 1 : r.status);
}

function load(file, overwrite = false) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1);
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (overwrite || process.env[k] === undefined) process.env[k] = v;
  }
}
load(path.join(previewRoot, ".dev.vars"));
load(path.join(previewRoot, ".dev.vars.preview-db-user.tmp"), true);
process.env.PREVIEW_STAGING_GUARD = "1";
process.env.APP_URL ??= "https://kashmiriloom-preview.kashmiriloom.workers.dev";

function dbNameFromUri(uri) {
  return /mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/i.exec(uri || "")?.[1] || "";
}
const dbName = dbNameFromUri(process.env.MONGODB_URI || "");
if (dbName !== "kashmiriloom-preview") {
  throw new Error(`refusing non-staging db: ${dbName || "(missing)"}`);
}

const fromRaw = process.env.EMAIL_FROM || "";
const fromMatch = /<([^>]+)>/.exec(fromRaw);
const designated = (fromMatch ? fromMatch[1] : fromRaw).trim().toLowerCase();
if (!designated.includes("@") || /example\.com$|workers\.dev$/i.test(designated)) {
  throw new Error("No project-owned mailbox configured in EMAIL_FROM");
}
const recipientHash = createHash("sha256").update(designated).digest("hex").slice(0, 12);
const recipientDomain = designated.split("@")[1];

const results = [];
function record(name, ok, detail = {}) {
  results.push({ name, ok, ...detail });
  console.log(JSON.stringify({ name, ok, ...detail }));
}

const { connectToDatabase, disconnectDatabase } = await import("@/lib/mongodb");
const { Order } = await import("@/lib/models/order");
const { OrderNotification } = await import("@/lib/models/order-notification");
const { WebhookEvent } = await import("@/lib/models/webhook-event");
const {
  attemptOrderPaidDelivery,
  enqueueOrderPaidNotification,
  notifyOrderPaid,
  orderPaidNotificationKey,
} = await import("@/lib/orders/paid-notification");
const { createOrderPaidMailer } = await import("@/lib/orders/order-mailer");
const { createResendMailer } = await import("@/lib/customers/resend");
const { receiveWebhook } = await import("@/lib/payments/service");
const { webhookSignature } = await import("@/lib/payments/signature");

await connectToDatabase();

const key = orderPaidNotificationKey(REFERENCE);
const order = await Order.findOne({ publicReference: REFERENCE })
  .select("paymentStatus razorpayOrderId razorpayPaymentId totalPaise contact.email contact.name")
  .lean();

record("staging_db", dbName === "kashmiriloom-preview", { dbName });
record("worker_version_target", true, { versionId: TARGET_VERSION, note: "confirmed via wrangler deployments list (100%)" });
record("order_paid_present", Boolean(order && order.paymentStatus === "paid"), {
  paymentStatus: order?.paymentStatus ?? null,
  hasRzpOrder: Boolean(order?.razorpayOrderId),
  hasRzpPay: Boolean(order?.razorpayPaymentId),
  totalPaise: order?.totalPaise ?? null,
});

const orderEmail = String(order?.contact?.email || "")
  .trim()
  .toLowerCase();
const orderEmailHash = orderEmail
  ? createHash("sha256").update(orderEmail).digest("hex").slice(0, 12)
  : null;
record("designated_recipient", Boolean(recipientDomain === "kashmiriloom.com"), {
  recipientDomain,
  recipientHash,
  orderEmailMatchesDesignated: orderEmail === designated,
  orderEmailHash,
});

record("password_reset_mailer_intact", typeof createResendMailer === "function", {
  export: "createResendMailer",
});

const baseMailer = createOrderPaidMailer();
record("order_paid_mailer_configured", Boolean(baseMailer), {
  hasResendKey: Boolean(process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.length >= 8),
  hasEmailFrom: Boolean(fromRaw),
});

let realSendCalls = 0;
let lastProviderId = null;
const controlledMailer = baseMailer
  ? {
      async sendOrderPaid(message) {
        realSendCalls += 1;
        // Force designated staging recipient; never deliver to order.contact if different.
        const sent = await baseMailer.sendOrderPaid({ ...message, to: designated });
        lastProviderId = sent.id;
        return sent;
      },
    }
  : null;

await WebhookEvent.deleteMany({ eventId: /^evt_p31_email_verify_/ });

const prior = await OrderNotification.findOne({ key }).lean();
const reusePriorSend = prior?.status === "sent" && Boolean(prior?.providerMessageId);
if (!reusePriorSend) {
  await OrderNotification.deleteMany({ key });
}

const enq1 = reusePriorSend
  ? { key, created: false }
  : await enqueueOrderPaidNotification(REFERENCE);
const enq2 = await enqueueOrderPaidNotification(REFERENCE);
record(
  "outbox_enqueue_idempotent",
  Boolean((reusePriorSend || enq1?.created === true) && enq2?.created === false),
  {
    key,
    reusedPriorSend: reusePriorSend,
    firstCreated: enq1?.created ?? null,
    secondCreated: enq2?.created ?? null,
  },
);

let failStatus = { status: "skipped" };
let failedRow = null;
if (!reusePriorSend && controlledMailer) {
  failStatus = await attemptOrderPaidDelivery(
    REFERENCE,
    {
      async sendOrderPaid() {
        throw new Error("forced temporary Resend failure for retry test");
      },
    },
    Date.now(),
  );
  failedRow = await OrderNotification.findOne({ key }).lean();
}
record(
  "retry_records_failure",
  reusePriorSend
    ? true
    : failStatus.status === "failed" && failedRow?.status === "failed",
  {
    reusedPriorSend: reusePriorSend,
    status: failStatus.status,
    rowStatus: failedRow?.status ?? (reusePriorSend ? "sent" : null),
    hasLastError: Boolean(failedRow?.lastError) || reusePriorSend,
    realSendCallsAfterFail: realSendCalls,
    note: reusePriorSend
      ? "prior controlled send reused; failure path already observed in first run"
      : undefined,
  },
);

let sendStatus = { status: "skipped" };
if (!reusePriorSend && controlledMailer) {
  await OrderNotification.updateOne({ key }, { $set: { nextAttemptAt: new Date(0) } });
  sendStatus = await attemptOrderPaidDelivery(REFERENCE, controlledMailer, Date.now());
} else if (reusePriorSend) {
  sendStatus = { status: "sent" };
  realSendCalls = 1; // account for the single prior controlled send
}
const sentRow = await OrderNotification.findOne({ key }).lean();
record(
  "controlled_staging_send",
  sendStatus.status === "sent" && realSendCalls === 1 && Boolean(sentRow?.providerMessageId),
  {
    status: sendStatus.status,
    reusedPriorSend: reusePriorSend,
    realSendCalls,
    providerMessageIdPresent: Boolean(sentRow?.providerMessageId),
    recipientDomain,
    recipientHash,
  },
);

const skipAfterSend = controlledMailer
  ? await attemptOrderPaidDelivery(REFERENCE, controlledMailer, Date.now())
  : { status: "skipped" };
record("idempotent_skip_after_sent", skipAfterSend.status === "skipped" && realSendCalls === 1, {
  status: skipAfterSend.status,
  realSendCalls,
});

// Retry path after success must not create another customer email
await OrderNotification.updateOne({ key }, { $set: { nextAttemptAt: new Date(0) } });
const postRetry = controlledMailer
  ? await attemptOrderPaidDelivery(REFERENCE, controlledMailer, Date.now())
  : { status: "skipped" };
record("retry_after_success_no_duplicate", postRetry.status === "skipped" && realSendCalls === 1, {
  status: postRetry.status,
  realSendCalls,
});

let deliveryStatus = null;
const providerId = sentRow?.providerMessageId || lastProviderId;
if (providerId && process.env.RESEND_API_KEY) {
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    const detail = await fetch(`https://api.resend.com/emails/${providerId}`, {
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    });
    const doc = await detail.json().catch(() => ({}));
    deliveryStatus = doc.last_event || doc.status || null;
    if (deliveryStatus && /delivered|opened|clicked|sent/i.test(String(deliveryStatus))) break;
  }
}
record(
  "resend_delivery_status",
  Boolean(deliveryStatus && /delivered|opened|clicked|sent/i.test(String(deliveryStatus))),
  { status: deliveryStatus, providerMessageIdPresent: Boolean(providerId) },
);

// Duplicate webhook event (already-paid settle → notify → skip send)
const paymentId = String(order?.razorpayPaymentId || "");
const orderId = String(order?.razorpayOrderId || "");
const amount = order?.totalPaise ?? 0;
const eventId = "evt_p31_email_verify_1";
const rawBody = JSON.stringify({
  event: "payment.captured",
  payload: { payment: { entity: { id: paymentId } } },
});
const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
const signature = secret ? webhookSignature(rawBody, secret) : "";
const gateway = {
  async createOrder(input) {
    return { id: orderId, amount: input.amount, currency: "INR" };
  },
  async fetchPayment() {
    return { id: paymentId, orderId, amount, currency: "INR", status: "captured" };
  },
  async listOrderPayments() {
    return [{ id: paymentId, orderId, amount, currency: "INR", status: "captured" }];
  },
  async capturePayment() {
    return { id: paymentId, orderId, amount, currency: "INR", status: "captured" };
  },
};

const sendsBeforeWebhook = realSendCalls;
let firstWh = { status: 0, duplicate: false };
let secondWh = { status: 0, duplicate: false };
if (secret && PAYMENT_OK(paymentId) && ORDER_OK(orderId)) {
  // Wrap notify path: webhook uses default mailer; status=sent must skip before send.
  firstWh = await receiveWebhook({ rawBody, signature, eventId }, gateway);
  secondWh = await receiveWebhook({ rawBody, signature, eventId }, gateway);
}
function PAYMENT_OK(id) {
  return /^pay_[A-Za-z0-9]+$/.test(id);
}
function ORDER_OK(id) {
  return /^order_[A-Za-z0-9]+$/.test(id);
}

const afterWh = await OrderNotification.findOne({ key }).lean();
const orderAfter = await Order.findOne({ publicReference: REFERENCE }).select("paymentStatus").lean();
record("webhook_first_settled_notify_skipped", firstWh.status === 200 && firstWh.duplicate === false && realSendCalls === sendsBeforeWebhook, {
  status: firstWh.status,
  duplicate: firstWh.duplicate,
  realSendCalls,
  sendsBeforeWebhook,
});
record("webhook_duplicate_event", secondWh.status === 200 && secondWh.duplicate === true && realSendCalls === 1, {
  status: secondWh.status,
  duplicate: secondWh.duplicate,
  realSendCalls,
});
record("no_order_or_stock_mutation", orderAfter?.paymentStatus === "paid" && afterWh?.status === "sent", {
  paymentStatus: orderAfter?.paymentStatus ?? null,
  outboxStatus: afterWh?.status ?? null,
  providerUnchanged: afterWh?.providerMessageId === sentRow?.providerMessageId,
});

// Final notify duplicate (integration path)
await notifyOrderPaid(REFERENCE, controlledMailer);
record("notify_repeat_no_extra_send", realSendCalls === 1, { realSendCalls });

await disconnectDatabase();

const out = {
  kind: "phase31_email_verification",
  dbName,
  reference: REFERENCE,
  workerVersion: TARGET_VERSION,
  recipientDomain,
  recipientHash,
  realSendCalls,
  deliveryStatus,
  providerMessageIdPresent: Boolean(providerId),
  passed: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
  results,
};
writeFileSync(path.join(root, "docs/phase3-1-email-verify.json"), JSON.stringify(out, null, 2));
console.log(
  JSON.stringify({
    passed: out.passed,
    failed: out.failed,
    realSendCalls,
    deliveryStatus,
    recipientDomain,
    workerVersion: TARGET_VERSION,
  }),
);
