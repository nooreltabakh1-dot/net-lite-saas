import { describe, expect, it } from "vitest";
import { PUSH_RETRY_CATEGORIES, shouldSendPush, announcementBudget, announcementBatchSize } from "./push-policy";

const pushCategories = [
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
] as const;

const inAppOnlyCategories = [
  "invoice_created",
  "customer_activity",
  "line_activity",
  // Three reminders about the same subscription go out on WhatsApp and in the
  // history; a phone notification for each one is noise.
  "subscription_reminder",
] as const;

describe("Push notification policy", () => {
  it.each(pushCategories)("allows important category %s to use Push", category => {
    expect(shouldSendPush(category)).toBe(true);
  });

  it.each(inAppOnlyCategories)("keeps routine category %s in-app only", category => {
    expect(shouldSendPush(category)).toBe(false);
  });
});

describe("scheduled Push retry categories", () => {
  it("retries only categories allowed to use Push", () => {
    expect(PUSH_RETRY_CATEGORIES).toEqual(pushCategories);
  });
});

describe("announcement pacing", () => {
  it("never exceeds the daily cap", () => {
    expect(announcementBudget(0)).toBe(200);
    expect(announcementBudget(199)).toBe(1);
    expect(announcementBudget(200)).toBe(0);
    expect(announcementBudget(250)).toBe(0);
    expect(announcementBudget(-5)).toBe(200);
  });

  it("sends no more than the budget, the per-pass limit and the pending count", () => {
    expect(announcementBatchSize(100, 200)).toBe(3);
    expect(announcementBatchSize(2, 200)).toBe(2);
    expect(announcementBatchSize(100, 1)).toBe(1);
    expect(announcementBatchSize(100, 0)).toBe(0);
    expect(announcementBatchSize(0, 200)).toBe(0);
  });
});
