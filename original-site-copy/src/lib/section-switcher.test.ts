import { describe, expect, it } from "vitest";
import {
  SECTION_BRAND_META,
  sectionCustomerLabel,
  sectionSubscriptionLabel,
  connectionStateLabel,
  renewalDaysForBrand,
  renewalDaysLabel,
  resolveSectionTargets,
  sectionBrandForSlug,
  sectionBrandLabel,
  sectionScopeLabel,
} from "./section-switcher";

const sections = [
  { tenantId: "etisalat-1", businessName: "اتصالات" },
  { tenantId: "we-1", businessName: "WE" },
];

describe("section brand", () => {
  it("reads the brand from the tenant slug, the same signal the section theming uses", () => {
    expect(sectionBrandForSlug("we-1234")).toBe("we");
    expect(sectionBrandForSlug("application-1234")).toBe("etisalat");
    expect(sectionBrandForSlug(null)).toBe("etisalat");
  });

  it("labels a section the way the merchant sees it, not by renewal day", () => {
    expect(sectionBrandLabel("we")).toBe("قسم وي");
    expect(sectionBrandLabel("etisalat")).toBe("قسم اتصالات");
    expect(SECTION_BRAND_META.we.label).toBe("قسم وي");
  });

  it("keeps the renewal day inside the section data", () => {
    expect(renewalDaysForBrand("etisalat")).toEqual([1, 15]);
    expect(renewalDaysForBrand("we")).toEqual([1, 16]);
    expect(renewalDaysLabel("etisalat")).toBe("يوم 1 و 15");
    expect(renewalDaysLabel("we")).toBe("يوم 1 و 16");
  });
});

describe("owner section actions", () => {
  it("targets every section when the owner picks both", () => {
    expect(resolveSectionTargets("both", sections, "we-1")).toEqual(["etisalat-1", "we-1"]);
  });

  it("targets only the selected section for a single-section action", () => {
    expect(resolveSectionTargets("single", sections, "we-1")).toEqual(["we-1"]);
  });

  it("never invents a target when the selection is not part of the account", () => {
    expect(resolveSectionTargets("single", sections, "someone-else")).toEqual([]);
  });

  it("names the exact sections an action covers", () => {
    expect(sectionScopeLabel("both", sections, "we-1")).toBe("كل أقسام التاجر");
    expect(sectionScopeLabel("single", sections, "we-1")).toBe("WE");
  });
});

describe("connection state", () => {
  it("says plainly when a section has never connected", () => {
    expect(connectionStateLabel({ online: false, lastSeenAt: null })).toBe("لم يتصل بعد");
    expect(connectionStateLabel({ online: false, lastSeenAt: "2026-12-01T10:00:00Z" })).toBe("غير متصل");
    expect(connectionStateLabel({ online: true, lastSeenAt: "2026-12-22T10:00:00Z" })).toBe("متصل الآن");
  });
});

describe("section summary line", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");

  it("reads the subscription state the same way the detail card does", () => {
    expect(sectionSubscriptionLabel({ freeMode: false, status: "active", endsAt: "2027-01-01T00:00:00Z" }, now)).toBe("مشترك");
    expect(sectionSubscriptionLabel({ freeMode: false, status: "active", endsAt: "2026-12-01T00:00:00Z" }, now)).toBe("منتهي");
    expect(sectionSubscriptionLabel({ freeMode: false, status: "free", trialEndsAt: "2027-01-01T00:00:00Z" }, now)).toBe("تجربة مجانية");
    expect(sectionSubscriptionLabel({ freeMode: false, status: "free", trialEndsAt: "2026-12-01T00:00:00Z" }, now)).toBe("منتهي");
    expect(sectionSubscriptionLabel({ freeMode: false }, now)).toBe("غير مشترك");
    expect(sectionSubscriptionLabel({ freeMode: true }, now)).toBe("الموقع مجاني حاليًا");
  });

  it("keeps the customer count short", () => {
    expect(sectionCustomerLabel(12)).toBe("12 عميل");
  });
});
