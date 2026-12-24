import { describe, expect, it } from "vitest";
import { buildReminderMessage, reminderEventId } from "./family-discount-reminder";

const DATE = "2026-12-28";

describe("secondary coupon / family discount reminder text", () => {
  it("counts the days and names no line", () => {
    const message = buildReminderMessage({ isWe: true, daysLeft: 3, expiryDate: DATE });
    expect(message.title).toBe("تذكير بموعد استلام القسيمة الثانوية");
    expect(message.body).toBe("باقي 3 أيام على موعد استلام القسيمة الثانوية — 2026-12-28.");
    expect(message.body).not.toMatch(/خط /);
  });

  it("says one day in words", () => {
    const message = buildReminderMessage({ isWe: true, daysLeft: 1, expiryDate: DATE });
    expect(message.body).toBe("باقي يوم واحد على موعد استلام القسيمة الثانوية — 2026-12-28.");
  });

  it("uses the pickup-day wording on the day itself", () => {
    const message = buildReminderMessage({ isWe: true, daysLeft: 0, expiryDate: DATE });
    expect(message.title).toBe("النهارده موعد استلام القسيمة الثانوية");
    expect(message.body).toBe("النهارده موعد استلام القسيمة الثانوية — 2026-12-28.");
  });

  it("uses the Etisalat discount wording", () => {
    const before = buildReminderMessage({ isWe: false, daysLeft: 2, expiryDate: DATE });
    expect(before.title).toBe("تذكير بقرب انتهاء خصم الخط العائلي");
    expect(before.body).toBe("باقي 2 أيام على موعد انتهاء خصم الخط العائلي — 2026-12-28.");
    const day = buildReminderMessage({ isWe: false, daysLeft: 0, expiryDate: DATE });
    expect(day.title).toBe("النهارده موعد انتهاء خصم الخط العائلي");
    expect(day.body).toBe("النهارده موعد انتهاء خصم الخط العائلي — 2026-12-28.");
  });
});

describe("reminder deduplication key", () => {
  it("is the same for every line of one merchant on one date and day", () => {
    const a = reminderEventId({ isWe: true, tenantId: "t1", expiryDate: DATE, today: "2026-12-25" });
    expect(a).toBe("we-secondary-coupon:t1:2026-12-28:2026-12-25");
    expect(reminderEventId({ isWe: true, tenantId: "t1", expiryDate: DATE, today: "2026-12-25" })).toBe(a);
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
