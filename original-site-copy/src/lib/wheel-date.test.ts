import { describe, expect, it } from "vitest";
import {
  WHEEL_ITEM_HEIGHT,
  centerScrollTop,
  clampDay,
  daysInMonth,
  defaultWheelDate,
  isDisabledDay,
  parseIsoDate,
  snapIndex,
  stepIndex,
  toIsoDate,
  wheelPad,
  wheelYearRange,
} from "./wheel-date";

describe("wheel date picker helpers", () => {
  it("round-trips the ISO value the field stores", () => {
    expect(parseIsoDate("2027-01-10")).toEqual({ y: 2027, m: 1, d: 10 });
    expect(toIsoDate({ y: 2027, m: 1, d: 10 })).toBe("2027-01-10");
    expect(toIsoDate({ y: 2027, m: 12, d: 5 })).toBe("2027-12-05");
    expect(parseIsoDate("")).toBeNull();
    expect(parseIsoDate("2027/01/10")).toBeNull();
    expect(parseIsoDate("2027-13-01")).toBeNull();
    expect(parseIsoDate("2027-02-30")).toBeNull();
  });

  it("knows the length of every month, including February", () => {
    expect(daysInMonth(2027, 1)).toBe(31);
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2027, 4)).toBe(30);
    expect(clampDay(2027, 2, 31)).toBe(28);
    expect(clampDay(2028, 2, 31)).toBe(29);
    expect(clampDay(2027, 4, 31)).toBe(30);
    expect(clampDay(2027, 1, 31)).toBe(31);
  });

  it("turns a scroll position into the row under the middle band", () => {
    expect(snapIndex(0)).toBe(0);
    expect(snapIndex(WHEEL_ITEM_HEIGHT * 4 + 6)).toBe(4);
    expect(snapIndex(WHEEL_ITEM_HEIGHT * 4 + 30)).toBe(5);
    expect(snapIndex(-40)).toBe(0);
    expect(snapIndex(WHEEL_ITEM_HEIGHT * 99, WHEEL_ITEM_HEIGHT, 31)).toBe(30);
    expect(centerScrollTop(7)).toBe(WHEEL_ITEM_HEIGHT * 7);
    expect(wheelPad()).toBe(WHEEL_ITEM_HEIGHT * 2);
  });

  it("steps one row at a time and stops at the ends", () => {
    expect(stepIndex(5, 1, 31)).toBe(6);
    expect(stepIndex(5, -1, 31)).toBe(4);
    expect(stepIndex(0, -1, 31)).toBe(0);
    expect(stepIndex(30, 1, 31)).toBe(30);
    expect(stepIndex(0, 5, 12)).toBe(5);
    expect(stepIndex(10, 5, 12)).toBe(11);
  });

  it("keeps the field's own min and max as the year range and the disabled rows", () => {
    expect(wheelYearRange("2026-03-01", "2028-09-30")).toEqual({ from: 2026, to: 2028 });
    expect(wheelYearRange(null, null, new Date("2026-12-21T00:00:00Z"))).toEqual({ from: 1966, to: 2036 });
    expect(isDisabledDay(2026, 1, 1, "2026-03-01", null)).toBe(true);
    expect(isDisabledDay(2026, 3, 1, "2026-03-01", null)).toBe(false);
    expect(isDisabledDay(2028, 9, 30, null, "2028-09-30")).toBe(false);
    expect(isDisabledDay(2028, 10, 1, null, "2028-09-30")).toBe(true);
    expect(isDisabledDay(2027, 5, 5)).toBe(false);
  });

  it("starts an empty field on today, or on the nearest allowed day", () => {
    const today = new Date("2026-12-21T09:00:00Z");
    expect(defaultWheelDate(null, null, today)).toEqual({ y: 2026, m: 12, d: 21 });
    expect(defaultWheelDate("2027-01-01", null, today)).toEqual({ y: 2027, m: 1, d: 1 });
    expect(defaultWheelDate(null, "2026-01-05", today)).toEqual({ y: 2026, m: 1, d: 5 });
  });
});
