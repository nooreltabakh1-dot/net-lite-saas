import { describe, expect, it } from "vitest";
import { PUSH_RETRY_CATEGORIES, shouldSendPush } from "./push-policy";

describe("Push notification policy", () => {
  it.each(["invoice_created", "customer_activity", "line_activity"] as const)(
    "keeps routine %s notifications in-app only",
    category => expect(shouldSendPush(category)).toBe(false),
  );

  it.each([
    "subscription_status", "subscription_reminder", "whatsapp_status",
    "merchant_application", "subscription_request", "capacity_request",
    "problem_report", "payment_proof", "platform_announcement", "scheduled_invoice_batch",
  ] as const)("allows important %s notifications to use Push", category => {
    expect(shouldSendPush(category)).toBe(true);
  });
});


describe("scheduled Push retry categories", () => {
  it("includes important Push categories only", () => {
    expect(PUSH_RETRY_CATEGORIES).toEqual([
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
    ]);
    expect(PUSH_RETRY_CATEGORIES).not.toContain("invoice_created");
    expect(PUSH_RETRY_CATEGORIES).not.toContain("customer_activity");
    expect(PUSH_RETRY_CATEGORIES).not.toContain("line_activity");
  });
});
