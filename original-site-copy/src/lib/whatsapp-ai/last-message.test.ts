import { describe, expect, it } from "vitest";
import { describeLastMessage, displaySender } from "./last-message";

const base = {
  from_number: "201112223334",
  body: "عندكم باقة 20 جيجا؟",
  created_at: "2026-12-24T14:29:37.989Z",
};

describe("describeLastMessage", () => {
  it("says the bot answered when a reply was sent", () => {
    const view = describeLastMessage({ ...base, status: "replied", reply_body: "أيوه متاحة" });
    expect(view).toMatchObject({ from: "201112223334", answered: true, note: "ردّ عليها البوت" });
  });

  it("names the reason a reply failed", () => {
    const view = describeLastMessage({ ...base, status: "failed", error: "gemini_key_missing" });
    expect(view?.answered).toBe(false);
    expect(view?.note).toBe("لم يردّ عليها البوت: مفتاح الذكاء الاصطناعي غير مضبوط");
  });

  it("tells the merchant the bot stood down because they answered", () => {
    const view = describeLastMessage({ ...base, status: "paused", error: "merchant_handling" });
    expect(view?.note).toBe("سكت البوت لأنك رديت على العميل بنفسك");
  });

  it("reports a breaker as a safety stop, not a failure", () => {
    const view = describeLastMessage({ ...base, status: "skipped", error: "daily_loop_breaker" });
    expect(view?.note).toBe("لم يردّ عليها البوت: البوت وقف عند حد الأمان اليومي");
  });

  it("keeps an unknown reason plain instead of showing a code", () => {
    const view = describeLastMessage({ ...base, status: "failed", error: "something_new" });
    expect(view?.note).toBe("لم يردّ عليها البوت: تعذر إكمال الرد");
  });

  it("trims a long message and collapses its whitespace", () => {
    const view = describeLastMessage({ ...base, status: "replied", body: `  ${"ا".repeat(600)}\n\n ` });
    expect(view?.body.length).toBe(401);
    expect(view?.body.endsWith("…")).toBe(true);
  });

  it("returns nothing when there is no message at all", () => {
    expect(describeLastMessage(null)).toBeNull();
  });
});

describe("displaySender", () => {
  it("keeps a real phone number", () => {
    expect(displaySender("201112223334")).toBe("201112223334");
  });

  it("hides a linked-identity id that is not a phone number", () => {
    expect(displaySender("56943448203340")).toBe("");
    expect(displaySender("1111111111111111111")).toBe("");
  });
});
