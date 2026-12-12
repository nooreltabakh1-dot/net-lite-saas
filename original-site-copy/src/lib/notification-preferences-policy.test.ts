import { describe, expect, it } from "vitest";
import { canSetNotificationPreference } from "./notification-preferences-policy";

describe("notification preference scope", () => {
  it.each([
    "merchant_application",
    "subscription_request",
    "capacity_request",
    "problem_report",
    "payment_proof",
  ])("allows the platform owner to configure %s", (category) => {
    expect(canSetNotificationPreference(null, category)).toBe(true);
  });

  it.each([
    "subscription_status",
    "subscription_reminder",
    "whatsapp_status",
    "scheduled_invoice_batch",
  ])("allows a merchant to configure %s", (category) => {
    expect(canSetNotificationPreference("tenant-1", category)).toBe(true);
  });

  it("does not allow merchant-only categories in owner scope", () => {
    expect(canSetNotificationPreference(null, "subscription_status")).toBe(false);
  });

  it("does not allow owner-only categories in merchant scope", () => {
    expect(canSetNotificationPreference("tenant-1", "payment_proof")).toBe(false);
  });

  it("rejects routine in-app-only categories in either scope", () => {
    for (const category of ["invoice_created", "customer_activity", "line_activity"]) {
      expect(canSetNotificationPreference(null, category)).toBe(false);
      expect(canSetNotificationPreference("tenant-1", category)).toBe(false);
    }
  });

  it("rejects unknown categories", () => {
    expect(canSetNotificationPreference(null, "unknown")).toBe(false);
    expect(canSetNotificationPreference("tenant-1", "unknown")).toBe(false);
  });
});
