import { describe, expect, it } from "vitest";
import { numberSwitchState, sectionsOnNumber } from "./switch";

describe("sectionsOnNumber", () => {
  it("returns the sections assigned to the same connection", () => {
    const assignments = [
      { tenant_id: "etisalat", connection_id: "number-1" },
      { tenant_id: "we", connection_id: "number-1" },
      { tenant_id: "other", connection_id: "number-2" },
    ];
    expect(sectionsOnNumber("we", assignments).sort()).toEqual(["etisalat", "we"]);
  });

  it("keeps a section that shares its number with two other sections", () => {
    const assignments = [
      { tenant_id: "a", connection_id: "n1" },
      { tenant_id: "b", connection_id: "n1" },
      { tenant_id: "c", connection_id: "n1" },
    ];
    expect(sectionsOnNumber("b", assignments).sort()).toEqual(["a", "b", "c"]);
  });

  it("treats a section with no number as its own island", () => {
    const assignments = [{ tenant_id: "other", connection_id: "number-2" }];
    expect(sectionsOnNumber("we", assignments)).toEqual(["we"]);
  });

  it("never loses the section it was asked about", () => {
    expect(sectionsOnNumber("we", [])).toEqual(["we"]);
  });
});

describe("numberSwitchState", () => {
  it("is on only when every section on the number is on", () => {
    const rows = [
      { tenant_id: "etisalat", enabled: true },
      { tenant_id: "we", enabled: false },
    ];
    expect(numberSwitchState(rows, ["etisalat", "we"])).toBe(false);
  });

  it("is on when every section is on", () => {
    const rows = [
      { tenant_id: "etisalat", enabled: true },
      { tenant_id: "we", enabled: true },
    ];
    expect(numberSwitchState(rows, ["etisalat", "we"])).toBe(true);
  });

  it("counts a section with no row as off", () => {
    expect(numberSwitchState([{ tenant_id: "we", enabled: true }], ["we", "etisalat"])).toBe(false);
  });

  it("is off for a section on its own that has no row", () => {
    expect(numberSwitchState([], ["we"])).toBe(false);
  });

  it("ignores rows belonging to another number", () => {
    const rows = [
      { tenant_id: "we", enabled: true },
      { tenant_id: "other", enabled: false },
    ];
    expect(numberSwitchState(rows, ["we"])).toBe(true);
  });
});
