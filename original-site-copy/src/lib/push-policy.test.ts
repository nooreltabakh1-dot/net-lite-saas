import { describe, expect, it } from "vitest";
import { PUSH_RETRY_CATEGORIES, shouldSendPush } from "./push-policy";

const allCategories = [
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
] as const;

describe("Push notification policy", () => {
  it.each(allCategories)("allows %s to use Push when its preference is enabled", category => {
    expect(shouldSendPush(category)).toBe(true);
  });
});

describe("scheduled Push retry categories", () => {
  it("retries every supported notification category", () => {
    expect(PUSH_RETRY_CATEGORIES).toEqual(allCategories);
  });
});
