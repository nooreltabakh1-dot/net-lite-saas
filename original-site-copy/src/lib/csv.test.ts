import { describe, expect, it } from "vitest";
import { parseCSV } from "./csv";

describe("parseCSV", () => {
  it("parses quoted fields with commas and quotes", () => {
    const rows = parseCSV('"name","price","notes"\n"العيله","220","a, ""b"""\r\n"Air","500",""\n');
    expect(rows).toEqual([
      { name: "العيله", price: "220", notes: 'a, "b"' },
      { name: "Air", price: "500", notes: "" },
    ]);
  });
});
