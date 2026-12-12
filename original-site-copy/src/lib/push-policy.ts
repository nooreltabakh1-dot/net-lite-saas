import type { NotificationCategory } from "./push.server";

// Every notification category can use Web Push. The recipient's saved
// category preference and enabled device subscription decide delivery.
export const PUSH_RETRY_CATEGORIES = [
  "invoice_created",
  "subscription_status",
  "subscription_reminder",
  "customer_activity",
  "line_activity",
  "whatsapp_status",
  "merchant_application",
  "subscription_request",
  "capacity_request",
  "problem_report",
  "payment_proof",
  "platform_announcement",
  "scheduled_invoice_batch",
] as const satisfies readonly NotificationCategory[];

export function shouldSendPush(_category: NotificationCategory): boolean {
  return true;
}
