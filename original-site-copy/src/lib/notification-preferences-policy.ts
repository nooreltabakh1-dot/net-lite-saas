const ownerPreferenceCategories = new Set([
  "merchant_application",
  "subscription_request",
  "capacity_request",
  "problem_report",
  "payment_proof",
]);

const merchantPreferenceCategories = new Set([
  "subscription_status",
  "subscription_reminder",
  "whatsapp_status",
  "scheduled_invoice_batch",
  "invoice_created",
  "customer_activity",
  "line_activity",
  "problem_report_update",
  "family_discount_expiry",
]);

/** Owner scope is represented by a null tenant; merchant scope requires a tenant ID. */
export function canSetNotificationPreference(tenantId: string | null, category: string): boolean {
  return tenantId === null
    ? ownerPreferenceCategories.has(category)
    : merchantPreferenceCategories.has(category);
}
