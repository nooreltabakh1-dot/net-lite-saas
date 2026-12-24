import type { NotificationCategory } from "./push.server";

// Keep routine activity in the in-app history, but reserve Web Push for
// events that need timely attention from the merchant or platform owner.
export const PUSH_RETRY_CATEGORIES = [
  "subscription_status",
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
  "we_secondary_coupon_expiry",
] as const satisfies readonly NotificationCategory[];

const pushCategorySet: ReadonlySet<NotificationCategory> = new Set(PUSH_RETRY_CATEGORIES);

export function shouldSendPush(category: NotificationCategory): boolean {
  return pushCategorySet.has(category);
}

/**
 * Bulk announcement WhatsApp sends are paced: one message at a time with a gap
 * between them. A QR-linked number that blasts a batch gets banned, and that
 * would stop every other message the platform sends.
 */
export const ANNOUNCEMENT_WHATSAPP_GAP_MS = 20_000;
export const ANNOUNCEMENT_WHATSAPP_MAX_PER_PASS = 3;
export const ANNOUNCEMENT_WHATSAPP_DAILY_CAP = 200;

/** How many announcement messages may still go out in the last 24 hours. */
export function announcementBudget(
  sentToday: number,
  cap: number = ANNOUNCEMENT_WHATSAPP_DAILY_CAP,
): number {
  const used = Number.isFinite(sentToday) ? Math.max(0, Math.floor(sentToday)) : 0;
  return Math.max(0, cap - used);
}

/** How many to send in one pass: the smallest of pending, budget and per-pass. */
export function announcementBatchSize(
  pending: number,
  budget: number,
  perPass: number = ANNOUNCEMENT_WHATSAPP_MAX_PER_PASS,
): number {
  const candidates = [pending, budget, perPass].map((value) =>
    Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0,
  );
  return Math.min(...candidates);
}
