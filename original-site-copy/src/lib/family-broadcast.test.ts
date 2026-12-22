import { describe, expect, it } from "vitest";
import { selectFamilyBroadcastRecipients } from "./family-broadcast";

const active = { customerStatus: "active", lineStatus: "active" };

describe("family line broadcast recipients", () => {
  it("keeps active customers on active lines and normalises the Egyptian number", () => {
    const result = selectFamilyBroadcastRecipients([{ ...active, customerId: "c1", name: "أحمد", phone: "01012345678" }]);
    expect(result.recipients).toEqual([{ customerId: "c1", name: "أحمد", phone: "201012345678" }]);
    expect(result.skipped).toEqual([]);
  });

  it("reports archived customers, paused lines and unusable numbers instead of dropping them", () => {
    const result = selectFamilyBroadcastRecipients([
      { ...active, customerId: "c1", name: "مرحّلة", phone: "01000000001", customerStatus: "archived" },
      { ...active, customerId: "c2", name: "موقوف", phone: "01000000002", lineStatus: "paused" },
      { ...active, customerId: "c3", name: "بلا رقم", phone: "" },
      { ...active, customerId: "c4", name: "رقم قصير", phone: "12345" },
    ]);
    expect(result.recipients).toEqual([]);
    expect(result.skipped.map((row) => row.reason)).toEqual(["archived", "inactive_line", "no_number", "invalid_number"]);
  });

  it("sends one message per number when the same customer has two lines in the family", () => {
    const result = selectFamilyBroadcastRecipients([
      { ...active, customerId: "c1", name: "سارة", phone: "01012345678" },
      { ...active, customerId: "c1", name: "سارة", phone: "01012345678" },
      { ...active, customerId: "c2", name: "منى", phone: "01112345678" },
    ]);
    expect(result.recipients).toHaveLength(2);
    expect(result.duplicates).toBe(1);
  });
});
