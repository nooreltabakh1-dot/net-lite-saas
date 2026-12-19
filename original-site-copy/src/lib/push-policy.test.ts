import { describe, expect, it } from "vitest";
import { PUSH_RETRY_CATEGORIES, shouldSendPush } from "./push-policy";

const pushCategories = [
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
] as const;

const inAppOnlyCategories = [
  "invoice_created",
  "customer_activity",
  "line_activity",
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
