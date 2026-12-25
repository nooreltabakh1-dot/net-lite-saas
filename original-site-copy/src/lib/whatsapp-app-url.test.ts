import { describe, expect, it } from "vitest";
import { isAndroidDevice, whatsappAppUrl, whatsappLink } from "./rules";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";

describe("whatsappAppUrl", () => {
  it("names the regular WhatsApp package on Android", () => {
    const url = whatsappAppUrl("01115108719", "أهلاً", "personal", ANDROID);
    expect(url).toContain("package=com.whatsapp;");
    expect(url).not.toContain("com.whatsapp.w4b");
  });

  it("names the Business package on Android", () => {
    const url = whatsappAppUrl("01115108719", "أهلاً", "business", ANDROID);
    expect(url).toContain("package=com.whatsapp.w4b;");
  });

  it("opens the international number with the message ready", () => {
    const url = whatsappAppUrl("01115108719", "أهلاً", "personal", ANDROID) ?? "";
    expect(url).toContain("phone=201115108719");
    expect(url).toContain(`text=${encodeURIComponent("أهلاً")}`);
  });

  it("carries a fallback so a phone without that app still sends", () => {
    const url = whatsappAppUrl("01115108719", "hi", "business", ANDROID) ?? "";
    expect(url).toContain("S.browser_fallback_url=");
    expect(decodeURIComponent(url)).toContain("https://wa.me/201115108719?text=hi");
  });

  it("uses the ordinary link off Android, where both apps share one", () => {
    expect(whatsappAppUrl("01115108719", "hi", "business", IPHONE)).toBe(whatsappLink("01115108719", "hi"));
    expect(whatsappAppUrl("01115108719", "hi", "personal", IPHONE)).toBe(whatsappLink("01115108719", "hi"));
  });

  it("returns nothing for a number that cannot be a WhatsApp number", () => {
    expect(whatsappAppUrl("123", "hi", "personal", ANDROID)).toBeNull();
  });
});

describe("isAndroidDevice", () => {
  it("recognises Android and leaves other phones alone", () => {
    expect(isAndroidDevice(ANDROID)).toBe(true);
    expect(isAndroidDevice(IPHONE)).toBe(false);
    expect(isAndroidDevice("")).toBe(false);
  });
});
