import type { NotificationCategory } from "./push.server";

// Keep routine activity in the in-app history, but reserve Web Push for
// events that need timely attention from the merchant or platform owner.
export const PUSH_RETRY_CATEGORIES = [
  "subscription_status",
  "subscription_reminder",
  "whatsapp_status",
  "merchant_application",
  "subscription_request",
  "capacity_request",
  "problem_report",
  "problem_report_update",
  "payment_proof",
  "platform_announcement",
  "scheduled_invoice_batch",
  "family_discount_expiry",
] as const satisfies readonly NotificationCategory[];

const pushCategorySet: ReadonlySet<NotificationCategory> = new Set(PUSH_RETRY_CATEGORIES);

export function shouldSendPush(category: NotificationCategory): boolean {
  return pushCategorySet.has(category);
}
