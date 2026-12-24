import { describe, expect, it } from "vitest";
import {
  DEFAULT_NETWORK_PREFIXES,
  buildPrefixNote,
  checkNumberAgainstSections,
  findMobile,
  networkForNumber,
  normalizeMobile,
  readNetworkPrefixes,
} from "./prefixes";

describe("the prefix map", () => {
  it("falls back to the confirmed prefixes", () => {
    expect(readNetworkPrefixes(null)).toEqual(DEFAULT_NETWORK_PREFIXES);
    expect(readNetworkPrefixes({ network_prefixes: {} })).toEqual(DEFAULT_NETWORK_PREFIXES);
    expect(readNetworkPrefixes({ network_prefixes: { we: [] } })).toEqual(DEFAULT_NETWORK_PREFIXES);
  });

  it("uses what the settings row says, so a correction needs no deploy", () => {
    const map = readNetworkPrefixes({ network_prefixes: { etisalat: ["011", "014"], we: ["015"] } });
    expect(map["etisalat"]).toEqual(["011", "014"]);
  });
});

describe("reading a number", () => {
  it("accepts the shapes a customer actually types", () => {
    expect(normalizeMobile("01123456789")).toBe("01123456789");
    expect(normalizeMobile("0112 345 6789")).toBe("01123456789");
    expect(normalizeMobile("+201123456789")).toBe("01123456789");
    expect(normalizeMobile("201123456789")).toBe("01123456789");
    expect(normalizeMobile("1123456789")).toBe("01123456789");
  });

  it("rejects anything that is not a mobile", () => {
    expect(normalizeMobile("12345")).toBe("");
    expect(normalizeMobile("")).toBe("");
  });

  it("finds the number inside a sentence", () => {
    expect(findMobile("الرقم اللي عايز أفعّله 01512345678 شكرًا")).toBe("01512345678");
    expect(findMobile("مفيش رقم")).toBe("");
  });

  it("knows which network a number belongs to", () => {
    expect(networkForNumber("01123456789", DEFAULT_NETWORK_PREFIXES)).toBe("etisalat");
    expect(networkForNumber("01512345678", DEFAULT_NETWORK_PREFIXES)).toBe("we");
    expect(networkForNumber("01012345678", DEFAULT_NETWORK_PREFIXES)).toBe("");
  });
});

describe("a number against the answering section", () => {
  it("passes a number on the section's own network", () => {
    const check = checkNumberAgainstSections("01123456789", ["اتصالات"], DEFAULT_NETWORK_PREFIXES);
    expect(check?.matches).toBe(true);
  });

  it("flags the other network's number", () => {
    const check = checkNumberAgainstSections("01512345678", ["اتصالات"], DEFAULT_NETWORK_PREFIXES);
    expect(check?.matches).toBe(false);
    expect(check?.numberNetwork).toBe("we");
  });

  it("flags a number no known network claims", () => {
    const check = checkNumberAgainstSections("01012345678", ["اتصالات"], DEFAULT_NETWORK_PREFIXES);
    expect(check?.matches).toBe(false);
    expect(check?.numberNetwork).toBe("");
  });

  it("accepts either network when one number serves both sections", () => {
    expect(checkNumberAgainstSections("01512345678", ["اتصالات", "وي"], DEFAULT_NETWORK_PREFIXES)?.matches).toBe(true);
    expect(checkNumberAgainstSections("01123456789", ["اتصالات", "وي"], DEFAULT_NETWORK_PREFIXES)?.matches).toBe(true);
  });
});

describe("the words for a wrong network", () => {
  const check = checkNumberAgainstSections("01512345678", ["اتصالات"], DEFAULT_NETWORK_PREFIXES);

  it("says nothing when the number fits", () => {
    expect(buildPrefixNote({ check: checkNumberAgainstSections("01123456789", ["اتصالات"], DEFAULT_NETWORK_PREFIXES), prefixes: DEFAULT_NETWORK_PREFIXES, offeredNetworks: ["اتصالات"] })).toBe("");
  });

  it("asks one short yes/no question about porting", () => {
    const note = buildPrefixNote({ check, prefixes: DEFAULT_NETWORK_PREFIXES, offeredNetworks: ["اتصالات"] });
    expect(note).toContain("هل الرقم اتحوّل لـاتصالات؟");
    expect(note).toContain("لو قال إن الرقم اتحوّل: كمّل الحجز عادي");
  });

  it("refuses plainly and offers the other network when it has packages", () => {
    const note = buildPrefixNote({ check, prefixes: DEFAULT_NETWORK_PREFIXES, offeredNetworks: ["اتصالات", "وي"] });
    expect(note).toContain("فمينفعش نحجز على الرقم ده");
    expect(note).toContain("عندنا باقات على شبكة وي وأرقامها بتبدأ 015");
    expect(note).toContain("متكمّلش الحجز خالص");
  });

  it("hands the customer to the merchant when there is nothing else to offer", () => {
    const note = buildPrefixNote({ check, prefixes: DEFAULT_NETWORK_PREFIXES, offeredNetworks: ["اتصالات"] });
    expect(note).toContain("صاحب النشاط هيتواصل معاك وتناقشه");
    expect(note).not.toContain("عندنا باقات على شبكة");
  });
});
