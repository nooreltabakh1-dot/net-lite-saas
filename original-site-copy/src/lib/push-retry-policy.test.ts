import { describe, expect, it } from "vitest";
import { MAX_PUSH_DELIVERY_ATTEMPTS, nextPushRetryAt } from "./push-retry-policy";

describe("bounded Push retry policy", () => {
  const now = new Date("2026-12-12T12:00:00.000Z");

  it.each([
    [1, "2026-12-12T12:15:00.000Z"],
    [2, "2026-12-12T13:00:00.000Z"],
    [3, "2026-12-12T16:00:00.000Z"],
    [4, "2026-12-13T00:00:00.000Z"],
  ] as const)("schedules attempt %s with bounded backoff", (attempt, expected) => {
    expect(nextPushRetryAt(attempt, now)).toBe(expected);
  });

  it("stops after the fifth attempt", () => {
    expect(MAX_PUSH_DELIVERY_ATTEMPTS).toBe(5);
    expect(nextPushRetryAt(5, now)).toBeNull();
  });

  it.each([0, -1, 1.5, Number.NaN])("rejects invalid attempt count %s", attempt => {
    expect(nextPushRetryAt(attempt, now)).toBeNull();
  });
});
