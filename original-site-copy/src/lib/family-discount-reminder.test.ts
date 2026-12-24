import { describe, expect, it } from "vitest";
import { buildReminderMessage, reminderEventId } from "./family-discount-reminder";

const DATE = "2026-12-28";

describe("family discount / secondary coupon reminder text", () => {
  it("names the line when the merchant has one line on that date", () => {
    const message = buildReminderMessage({ isWe: true, daysLeft: 3, expiryDate: DATE, names: ["خط أحمد"] });
    expect(message.body).toBe("باقي 3 أيام على موعد استلام القسيمة الثانوية للخط خط أحمد — 2026-12-28.");
    expect(message.phrase).toBe("للخط خط أحمد");
  });

  it("counts the lines when the merchant has several on the same date", () => {
    const message = buildReminderMessage({ isWe: true, daysLeft: 3, expiryDate: DATE, names: ["أ", "ب", "ج", "د"] });
    expect(message.body).toBe("باقي 3 أيام على موعد استلام القسيمة الثانوية لـ 4 خطوط — 2026-12-28.");
    expect(message.phrase).toBe("لـ 4 خطوط");
  });

  it("uses the same wording on the pickup day", () => {
    const message = buildReminderMessage({ isWe: true, daysLeft: 0, expiryDate: DATE, names: ["أ", "ب", "ج", "د"] });
    expect(message.title).toBe("النهارده موعد استلام القسيمة الثانوية");
    expect(message.body).toBe("النهارده موعد استلام القسيمة الثانوية لـ 4 خطوط — 2026-12-28.");
  });

  it("keeps the Etisalat discount wording and counts several lines", () => {
    const message = buildReminderMessage({ isWe: false, daysLeft: 2, expiryDate: DATE, names: ["أ", "ب"] });
    expect(message.title).toBe("تذكير بقرب انتهاء خصم الخط العائلي");
    expect(message.body).toBe("متبقي 2 أيام على انتهاء الخصم لـ 2 خطوط. تاريخ الانتهاء: 2026-12-28.");
  });

  it("says one day in words instead of a number", () => {
    const message = buildReminderMessage({ isWe: true, daysLeft: 1, expiryDate: DATE, names: ["أ", "ب"] });
    expect(message.body).toBe("باقي يوم واحد على موعد استلام القسيمة الثانوية لـ 2 خطوط — 2026-12-28.");
  });
});

describe("reminder deduplication key", () => {
  it("is the same for every line of one merchant on one date and day", () => {
    const a = reminderEventId({ isWe: true, tenantId: "t1", expiryDate: DATE, today: "2026-12-25" });
    const b = reminderEventId({ isWe: true, tenantId: "t1", expiryDate: DATE, today: "2026-12-25" });
    expect(a).toBe(b);
    expect(a).toBe("we-secondary-coupon:t1:2026-12-28:2026-12-25");
  });

  it("differs per day, per date, per reminder kind and per merchant", () => {
    const base = { isWe: true, tenantId: "t1", expiryDate: DATE, today: "2026-12-25" };
    const ids = new Set([
      reminderEventId(base),
      reminderEventId({ ...base, today: "2026-12-26" }),
      reminderEventId({ ...base, expiryDate: "2026-12-29" }),
      reminderEventId({ ...base, isWe: false }),
      reminderEventId({ ...base, tenantId: "t2" }),
    ]);
    expect(ids.size).toBe(5);
  });
});
