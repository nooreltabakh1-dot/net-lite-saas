import { describe, expect, it } from "vitest";
import { isValidEgyptMobile, normalizeEgyptMobile, validateMerchantContact } from "./merchant-contact";

describe("normalizeEgyptMobile", () => {
  it("accepts every shape of the same number", () => {
    for (const input of ["01012345678", "+201012345678", "201012345678", "00201012345678", "1012345678", "010 1234 5678"]) {
      expect(normalizeEgyptMobile(input)).toBe("01012345678");
    }
  });

  it("does not invent a number it cannot read", () => {
    expect(normalizeEgyptMobile("12345")).toBe("12345");
    expect(normalizeEgyptMobile("")).toBe("");
  });
});

describe("isValidEgyptMobile", () => {
  it("accepts 010, 011, 012 and 015", () => {
    for (const phone of ["01012345678", "01112345678", "01212345678", "01512345678"]) {
      expect(isValidEgyptMobile(phone)).toBe(true);
    }
  });

  it("rejects landlines, short numbers and other prefixes", () => {
    for (const phone of ["0345678901", "01312345678", "0101234567", "010123456789", "0101234567a"]) {
      expect(isValidEgyptMobile(phone)).toBe(false);
    }
  });
});

describe("validateMerchantContact", () => {
  it("returns the stored shape for a valid pair", () => {
    expect(validateMerchantContact("  محمد   أحمد ", "+20 101 234 5678")).toEqual({
      ok: true, name: "محمد أحمد", phone: "01012345678",
    });
  });

  it("refuses an empty name", () => {
    const result = validateMerchantContact("   ", "01012345678");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.field).toBe("name");
  });

  it("refuses an empty number", () => {
    const result = validateMerchantContact("محمد", "");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.field).toBe("phone");
  });

  it("refuses a number that is not an Egyptian mobile", () => {
    const result = validateMerchantContact("محمد", "0345678901");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("01012345678");
  });
});
