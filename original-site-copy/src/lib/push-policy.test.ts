import { describe, expect, it } from "vitest";
import { shouldSendPush } from "./push-policy";

describe("Push notification policy", () => {
  it.each(["invoice_created", "customer_activity", "line_activity"] as const)(
    "keeps routine %s notifications in-app only",
    category => expect(shouldSendPush(category)).toBe(false),
  );

  it.each([
    "subscription_status", "subscription_reminder", "whatsapp_status",
    "merchant_application", "subscription_request", "capacity_request",
    "problem_report", "payment_proof",
  ] as const)("allows important %s notifications to use Push", category => {
    expect(shouldSendPush(category)).toBe(true);
  });
});
