import { describe, expect, it } from "vitest";
import { packageLines } from "./package-lines";

const family = [
  { name: "العيله", type: "mobile", sizeGb: 20, minutes: 1000, price: 260 },
  { name: "العيله", type: "mobile", sizeGb: 40, minutes: 2000, price: 400 },
];

describe("packageLines", () => {
  it("leads with the facts and drops a name that repeats on every line", () => {
    expect(packageLines(family)).toEqual(["• 20 جيجا · 1000 دقيقة · 260 جنيه", "• 40 جيجا · 2000 دقيقة · 400 جنيه"]);
  });

  it("keeps the name when the names differ", () => {
    const lines = packageLines([
      { name: "بيتي", type: "mobile", sizeGb: 20, minutes: 0, price: 260 },
      { name: "العيله", type: "mobile", sizeGb: 40, minutes: 0, price: 400 },
    ]);
    expect(lines[0]).toBe("• 20 جيجا · بدون دقايق · 260 جنيه · بيتي");
    expect(lines[1]).toBe("• 40 جيجا · بدون دقايق · 400 جنيه · العيله");
  });

  it("names the type only when the list mixes types", () => {
    const lines = packageLines([
      { name: "العيله", type: "mobile", sizeGb: 20, minutes: 1000, price: 260 },
      { name: "العيله", type: "air", sizeGb: 100, minutes: 0, price: 500 },
    ]);
    expect(lines[0]).toBe("• 20 جيجا · 1000 دقيقة · 260 جنيه");
    expect(lines[1]).toBe("• 100 جيجا · 500 جنيه · راوتر Air");
  });

  it("says which section a package belongs to when a number serves several", () => {
    const lines = packageLines(
      [
        { name: "باقة", type: "mobile", sizeGb: 20, minutes: 0, price: 260, section: "وي" },
        { name: "باقة", type: "mobile", sizeGb: 30, minutes: 0, price: 300, section: "اتصالات" },
      ],
      { sections: 2 },
    );
    expect(lines[0]).toBe("• 20 جيجا · بدون دقايق · 260 جنيه · وي");
    expect(lines[1]).toBe("• 30 جيجا · بدون دقايق · 300 جنيه · اتصالات");
  });

  it("leaves the section out when only one section is answering", () => {
    const lines = packageLines([{ name: "باقة", type: "mobile", sizeGb: 20, minutes: 0, price: 260, section: "وي" }], {
      sections: 1,
    });
    expect(lines[0]).toBe("• 20 جيجا · بدون دقايق · 260 جنيه");
  });

  it("has nothing to say when there are no packages", () => {
    expect(packageLines([])).toEqual([]);
  });
});

describe("packageLines and packages with no minutes", () => {
  it("tells two packages apart when only one has minutes", () => {
    const lines = packageLines([
      { name: "العيله", type: "mobile", sizeGb: 20, minutes: 0, price: 260 },
      { name: "العيله", type: "mobile", sizeGb: 20, minutes: 1000, price: 260 },
    ]);
    expect(lines[0]).toBe("• 20 جيجا · بدون دقايق · 260 جنيه");
    expect(lines[1]).toBe("• 20 جيجا · 1000 دقيقة · 260 جنيه");
  });

  it("keeps the fact out of an Air package, where minutes never exist", () => {
    expect(packageLines([{ name: "هوم", type: "air", sizeGb: 100, minutes: 0, price: 500 }])[0]).toBe(
      "• 100 جيجا · 500 جنيه · راوتر Air",
    );
  });
});

describe("the money mark", () => {
  it("points at the only price in a one-package list", () => {
    const lines = packageLines([{ name: "هوم", type: "air", sizeGb: 100, minutes: 0, price: 500 }], { single: true });
    expect(lines[0]).toBe("• 100 جيجا · 💰 500 جنيه · راوتر Air");
  });
});
