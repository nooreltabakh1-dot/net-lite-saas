import { describe, expect, it } from "vitest";
import { hasPendingRequest, sectionKeyForSlug, sectionLabel, sectionRequestStatusLabel, sectionRequestTitle } from "./section-requests";

describe("section requests", () => {
  it("reads the section a tenant slug belongs to", () => {
    expect(sectionKeyForSlug("we-714da0989f024d42858af451dac8cdc2")).toBe("we");
    expect(sectionKeyForSlug("application-4235834f-1082-40b0-889c-e4e209511d0a")).toBe("etisalat");
    expect(sectionKeyForSlug(null)).toBe("etisalat");
  });

  it("names the section and the request card in each direction", () => {
    expect(sectionLabel("we")).toBe("WE");
    expect(sectionLabel("etisalat")).toBe("اتصالات");
    expect(sectionRequestTitle("we")).toBe("إرسال طلب إضافة قسم WE للإدارة");
    expect(sectionRequestTitle("etisalat")).toBe("إرسال طلب إضافة قسم اتصالات للإدارة");
  });

  it("only counts a pending request for the same section", () => {
    const requests = [
      { requested_section: "we", status: "pending" },
      { requested_section: "etisalat", status: "rejected" },
    ];
    expect(hasPendingRequest(requests, "we")).toBe(true);
    expect(hasPendingRequest(requests, "etisalat")).toBe(false);
    expect(hasPendingRequest([], "we")).toBe(false);
    expect(hasPendingRequest(null, "we")).toBe(false);
  });

  it("labels the review status", () => {
    expect(sectionRequestStatusLabel("pending")).toBe("قيد المراجعة");
    expect(sectionRequestStatusLabel("approved")).toBe("تمت الموافقة");
    expect(sectionRequestStatusLabel("rejected")).toBe("مرفوض");
    expect(sectionRequestStatusLabel(null)).toBe("");
  });
});
