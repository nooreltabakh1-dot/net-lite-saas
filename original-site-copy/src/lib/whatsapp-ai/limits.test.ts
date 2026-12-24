import { describe, expect, it } from "vitest";
import {
  DEFAULT_LIMITS,
  burstWindowStart,
  customerBurstReached,
  dailyLimitReached,
  handoverActive,
  HANDOVER_MINUTES,
  handoverExpiry,
  readLimits,
  startOfBusinessDay,
} from "./limits";

describe("runaway-loop breakers", () => {
  it("sit far above a real merchant day", () => {
    // A busy merchant answers a few hundred customers a day; the breaker is
    // an order of magnitude above that so it cannot bite real usage.
    expect(DEFAULT_LIMITS.dailyReplyLimit).toBeGreaterThanOrEqual(1000);
    expect(DEFAULT_LIMITS.customerBurstLimit).toBeGreaterThanOrEqual(10);
  });

  it("fall back to the defaults when the platform row is missing", () => {
    expect(readLimits(null)).toEqual(DEFAULT_LIMITS);
  });

  it("take the platform row so they can be raised without a deploy", () => {
    expect(
      readLimits({
        daily_reply_limit: 5000,
        customer_burst_limit: 20,
        customer_burst_window_minutes: 5,
      }),
    ).toEqual({ dailyReplyLimit: 5000, customerBurstLimit: 20, customerBurstWindowMinutes: 5 });
  });

  it("ignore nonsense values instead of disabling the breaker", () => {
    expect(readLimits({ daily_reply_limit: 0, customer_burst_limit: -3 }).dailyReplyLimit).toBe(
      DEFAULT_LIMITS.dailyReplyLimit,
    );
    expect(readLimits({ customer_burst_limit: "abc" }).customerBurstLimit).toBe(DEFAULT_LIMITS.customerBurstLimit);
  });

  it("trip only at the limit", () => {
    const limits = { dailyReplyLimit: 100, customerBurstLimit: 5, customerBurstWindowMinutes: 10 };
    expect(dailyLimitReached(99, limits)).toBe(false);
    expect(dailyLimitReached(100, limits)).toBe(true);
    expect(customerBurstReached(4, limits)).toBe(false);
    expect(customerBurstReached(5, limits)).toBe(true);
  });

  it("count the burst over the configured window", () => {
    const limits = { dailyReplyLimit: 100, customerBurstLimit: 5, customerBurstWindowMinutes: 10 };
    const now = new Date("2026-12-24T12:00:00Z");
    expect(burstWindowStart(limits, now).toISOString()).toBe("2026-12-24T11:50:00.000Z");
  });

  it("count the day from Cairo midnight", () => {
    const start = startOfBusinessDay(new Date("2026-12-24T22:30:00Z"));
    // 22:30 UTC is 00:30 on the 25th in Cairo, so the day starts on the 25th.
    expect(start.toISOString()).toBe("2026-12-24T22:00:00.000Z");
  });
});

describe("handover", () => {
  it("expires a quarter of an hour after the merchant's message", () => {
    const from = new Date("2026-12-24T12:00:00Z");
    expect(HANDOVER_MINUTES).toBe(15);
    expect(handoverExpiry(from).toISOString()).toBe("2026-12-24T12:15:00.000Z");
  });

  it("is active only while the pause is in the future", () => {
    const now = new Date("2026-12-24T12:10:00Z");
    expect(handoverActive("2026-12-24T12:30:00Z", now)).toBe(true);
    expect(handoverActive("2026-12-24T12:05:00Z", now)).toBe(false);
    expect(handoverActive(null, now)).toBe(false);
    expect(handoverActive("not-a-date", now)).toBe(false);
  });
});
