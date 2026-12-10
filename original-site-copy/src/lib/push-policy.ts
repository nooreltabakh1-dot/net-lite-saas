import type { NotificationCategory } from "./push.server";

// Routine merchant activity stays in the in-app notification history only.
const inAppOnlyCategories = new Set<NotificationCategory>([
  "invoice_created",
  "customer_activity",
  "line_activity",
]);

export function shouldSendPush(category: NotificationCategory): boolean {
  return !inAppOnlyCategories.has(category);
}
