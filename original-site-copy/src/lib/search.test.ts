import { describe, expect, it } from "vitest";
import { filterFamilyLines } from "./search";

const lines = [
  { group_number: "01012345678", name: "محمد حسن" },
  { group_number: "01198765432", name: "منى هبة" },
  { group_number: "01255550000", name: "أحمد فاطمة" },
];

describe("filterFamilyLines", () => {
  it("matches the full family number", () => {
    expect(filterFamilyLines(lines, "01012345678")).toEqual([lines[0]]);
  });

  it("matches a middle fragment of the number", () => {
    expect(filterFamilyLines(lines, "3456")).toEqual([lines[0]]);
  });

  it("matches Arabic-Indic digits", () => {
    expect(filterFamilyLines(lines, "٠١١٩٨٧")).toEqual([lines[1]]);
  });

  it("matches owner names with the ه/ة trailing-letter variant", () => {
    expect(filterFamilyLines(lines, "فاطمه")).toEqual([lines[2]]);
  });

  it("returns every line for an empty query", () => {
    expect(filterFamilyLines(lines, "")).toEqual(lines);
  });

  it("returns no lines for a miss", () => {
    expect(filterFamilyLines(lines, "999999")).toEqual([]);
  });
});
