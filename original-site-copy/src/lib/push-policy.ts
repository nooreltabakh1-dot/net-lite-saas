import type { NotificationCategory } from "./push.server";

// Routine merchant activity stays in the in-app notification history only.
const inAppOnlyCategories = new Set<NotificationCategory>([
  "invoice_created",
  "customer_activity",
  "line_activity",
]);

export const PUSH_RETRY_CATEGORIES = [
  "subscription_status",
  "subscription_reminder",
  "whatsapp_status",
  "merchant_application",
  "subscription_request",
  "capacity_request",
  "problem_report",
  "payment_proof",
  "platform_announcement",
  "scheduled_invoice_batch",
] as const satisfies readonly NotificationCategory[];

export function shouldSendPush(category: NotificationCategory): boolean {
  return !inAppOnlyCategories.has(category);
}
