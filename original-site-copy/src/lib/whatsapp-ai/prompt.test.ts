import { describe, expect, it } from "vitest";
import { buildSystemPrompt, contactForCustomer, scrubPlatformIdentity } from "./prompt";

const section = { name: "باقات وي", phone: "01012345678", payments: "فودافون كاش" };
const family = [
  { name: "العيله", type: "mobile", sizeGb: 20, minutes: 1000, price: 260, section: "باقات وي" },
  { name: "العيله", type: "mobile", sizeGb: 40, minutes: 2000, price: 400, section: "باقات وي" },
];

describe("scrubPlatformIdentity", () => {
  it("removes the platform's names and address from anything the merchant typed", () => {
    expect(scrubPlatformIdentity("باقات Net Lite")).toBe("باقات");
    expect(scrubPlatformIdentity("نت لايت وي")).toBe("وي");
    expect(scrubPlatformIdentity("net.lite1.workers.dev")).toBe("net.");
    expect(scrubPlatformIdentity("Omdaa")).toBe("");
  });
});

describe("contactForCustomer", () => {
  it("keeps the merchant's own number", () => {
    expect(contactForCustomer("01012345678")).toBe("01012345678");
  });

  it("returns nothing when the merchant set no number", () => {
    expect(contactForCustomer("")).toBe("");
    expect(contactForCustomer("  ")).toBe("");
    expect(contactForCustomer("123")).toBe("");
  });
});

describe("buildSystemPrompt", () => {
  it("prints package facts and no empty field", () => {
    const prompt = buildSystemPrompt({
      sections: [section],
      packages: [{ name: "راوتر", type: "mobile", sizeGb: 0, minutes: 0, price: 350, section: "باقات وي" }],
    });
    expect(prompt).toContain("- بدون دقايق · 350 جنيه");
    expect(prompt).not.toContain("0 دقيقة");
    expect(prompt).not.toContain("0 جيجا");
  });

  it("omits a section fact the merchant left empty", () => {
    const prompt = buildSystemPrompt({
      sections: [{ name: "باقات اتصالات", phone: "", payments: "" }],
      packages: family,
    });
    expect(prompt).toContain("قسم باقات اتصالات");
    expect(prompt).not.toContain("رقم التواصل غير متاح");
    expect(prompt).not.toContain("غير محددة");
  });

  it("tells the model there is no number when the merchant set none", () => {
    const prompt = buildSystemPrompt({ sections: [{ name: "وي", phone: "", payments: "" }], packages: family });
    expect(prompt).toContain("مفيش رقم تواصل للنشاط");
    expect(prompt).not.toMatch(/\d{8,}/);
  });

  it("passes the merchant's own number and forbids any other", () => {
    const prompt = buildSystemPrompt({ sections: [section], packages: family });
    expect(prompt).toContain("01012345678");
    expect(prompt).toContain("متدّيش أي رقم تاني");
  });

  it("never carries the platform's identity into the prompt", () => {
    const prompt = buildSystemPrompt({
      sections: [{ name: "Net Lite", phone: "01012345678", payments: "نت لايت" }],
      packages: family,
    });
    expect(prompt.toLowerCase()).not.toContain("net lite");
    expect(prompt).not.toContain("نت لايت");
    expect(prompt).toContain("متذكرش أي منصة");
  });

  it("says plainly when there are no packages instead of inventing any", () => {
    const prompt = buildSystemPrompt({ sections: [section], packages: [] });
    expect(prompt).toContain("لا توجد باقات مسجلة");
  });
});
