import { describe, expect, it } from "vitest";

import { asBillingTerm, isCurrentPlanCard } from "./plan-term";

const starter = "11111111-1111-1111-1111-111111111111";
const growth = "22222222-2222-2222-2222-222222222222";

describe("asBillingTerm", () => {
  it("reads the stored annual term", () => {
    expect(asBillingTerm("annual")).toBe("annual");
  });

  it("treats monthly, missing and unknown values as monthly", () => {
    expect(asBillingTerm("monthly")).toBe("monthly");
    expect(asBillingTerm(undefined)).toBe("monthly");
    expect(asBillingTerm(null)).toBe("monthly");
    expect(asBillingTerm("")).toBe("monthly");
  });
});

describe("isCurrentPlanCard", () => {
  it("marks the monthly card as current for a merchant on the monthly term", () => {
    expect(isCurrentPlanCard(starter, starter, "monthly", "monthly")).toBe(true);
  });

  it("does not mark the annual card as current for a merchant on the monthly term", () => {
    // The bug: the plan id matched, so the yearly version of his own plan was
    // labelled "باقتك الحالية" and could not be selected.
    expect(isCurrentPlanCard(starter, starter, "annual", "monthly")).toBe(false);
  });

  it("marks the annual card as current for a merchant on the annual term", () => {
    expect(isCurrentPlanCard(starter, starter, "annual", "annual")).toBe(true);
  });

  it("does not mark the monthly card as current for a merchant on the annual term", () => {
    expect(isCurrentPlanCard(starter, starter, "monthly", "annual")).toBe(false);
  });

  it("never marks a different plan as current", () => {
    expect(isCurrentPlanCard(growth, starter, "monthly", "monthly")).toBe(false);
    expect(isCurrentPlanCard(growth, starter, "annual", "annual")).toBe(false);
  });

  it("never marks a card as current when there is no subscription plan", () => {
    expect(isCurrentPlanCard(starter, null, "monthly", "monthly")).toBe(false);
    expect(isCurrentPlanCard(starter, undefined, "annual", undefined)).toBe(false);
  });
});
