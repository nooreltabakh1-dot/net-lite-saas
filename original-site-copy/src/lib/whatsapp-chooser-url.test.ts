import { describe, expect, it } from "vitest";
import { isInsideNetLiteApp, whatsappChooserUrl, whatsappLink } from "./rules";

const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

describe("whatsappChooserUrl", () => {
  it("hands Android an intent with no package, so the phone shows its own chooser", () => {
    const url = whatsappChooserUrl("01115108719", "أهلاً", ANDROID) ?? "";
    expect(url.startsWith("intent://send?")).toBe(true);
    expect(url).toContain("scheme=whatsapp");
    expect(url).not.toContain("package=");
  });

  it("opens the international number with the message ready", () => {
    const url = whatsappChooserUrl("01115108719", "أهلاً", ANDROID) ?? "";
    expect(url).toContain("phone=201115108719");
    expect(url).toContain(`text=${encodeURIComponent("أهلاً")}`);
  });

  it("keeps a fallback so a phone without WhatsApp still sends in the browser", () => {
    const url = whatsappChooserUrl("01115108719", "hi", ANDROID) ?? "";
    expect(url).toContain("S.browser_fallback_url=");
    expect(decodeURIComponent(url)).toContain("https://wa.me/201115108719?text=hi");
  });

  it("uses the ordinary link off Android, where both apps share one entry point", () => {
    expect(whatsappChooserUrl("01115108719", "hi", IPHONE)).toBe(whatsappLink("01115108719", "hi"));
  });

  it("returns nothing for a number that cannot be a WhatsApp number", () => {
    expect(whatsappChooserUrl("123", "hi", ANDROID)).toBeNull();
  });

  it("uses the app's own scheme inside the Android app, where intent links are blocked", () => {
    const url = whatsappChooserUrl("01115108719", "أهلاً", ANDROID, true) ?? "";
    expect(url.startsWith("netlite://whatsapp?")).toBe(true);
    expect(url).toContain("phone=201115108719");
    expect(url).toContain(`text=${encodeURIComponent("أهلاً")}`);
    expect(url).not.toContain("intent://");
  });

  it("keeps the browser intent when the flag is off", () => {
    expect(whatsappChooserUrl("01115108719", "hi", ANDROID, false) ?? "").toContain("intent://send?");
  });
});

describe("isInsideNetLiteApp", () => {
  it("recognises the app's referrer", () => {
    expect(isInsideNetLiteApp("android-app://com.netlite.app/https/net.lite1.workers.dev/customers", null)).toBe(true);
  });

  it("remembers it for the rest of the session", () => {
    expect(isInsideNetLiteApp("https://net.lite1.workers.dev/customers", "1")).toBe(true);
  });

  it("stays out of the way in a plain browser", () => {
    expect(isInsideNetLiteApp("https://net.lite1.workers.dev/customers", null)).toBe(false);
    expect(isInsideNetLiteApp("", "")).toBe(false);
  });
});
