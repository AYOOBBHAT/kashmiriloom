import "server-only";

import { Resend } from "resend";
import { readEmailFrom } from "@/lib/customers/config";
import { formatInrFromPaise } from "@/lib/money";

export type OrderPaidMail = {
  to: string;
  customerName: string;
  orderReference: string;
  orderUrl: string;
  lines: Array<{ name: string; quantity: number; unitPricePaise: number }>;
  totalPaise: number;
};

export type OrderPaidMailer = {
  sendOrderPaid(message: OrderPaidMail): Promise<{ id: string | null }>;
};

type SendClient = {
  emails: {
    send(message: {
      from: string;
      to: string;
      subject: string;
      text: string;
    }): Promise<{ data?: { id?: string } | null; error?: { message?: string } | null } | { id?: string }>;
  };
};

export function createOrderPaidMailer(
  client: SendClient | null = defaultClient(),
  from = readEmailFrom(),
): OrderPaidMailer | null {
  if (!client || !from) {
    return null;
  }
  return {
    async sendOrderPaid(message) {
      const lineText = message.lines
        .map((line) => `- ${line.name} × ${line.quantity} · ${formatInrFromPaise(line.unitPricePaise * line.quantity)}`)
        .join("\n");
      const result = await client.emails.send({
        from,
        to: message.to,
        subject: `Order ${message.orderReference} confirmed — KashmiriLoom`,
        text: [
          `Hello ${message.customerName},`,
          "",
          "Thank you. Payment for your KashmiriLoom order was confirmed.",
          "",
          `Order reference: ${message.orderReference}`,
          "",
          "Items:",
          lineText || "- (none)",
          "",
          `Total: ${formatInrFromPaise(message.totalPaise)}`,
          "",
          `View your order: ${message.orderUrl}`,
          "",
          "If you did not place this order, reply to this message or contact support.",
        ].join("\n"),
      });
      if (result && typeof result === "object" && "error" in result && result.error) {
        throw new Error(String(result.error.message || "Resend rejected the message."));
      }
      const id =
        result && typeof result === "object" && "data" in result
          ? (result.data?.id ?? null)
          : result && typeof result === "object" && "id" in result
            ? (result.id ?? null)
            : null;
      return { id: typeof id === "string" ? id : null };
    },
  };
}

function defaultClient(): SendClient | null {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  if (apiKey.length < 8) {
    return null;
  }
  return new Resend(apiKey) as unknown as SendClient;
}
