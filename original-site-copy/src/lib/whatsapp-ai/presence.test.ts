import { describe, expect, it } from "vitest";
import { PRESENCE_TIMEOUT_MS, TYPING_REFRESH_MS, readPresenceSettings, showTyping, typingJid } from "./presence";

function fakeFetch(status: number, body = "") {
  const calls: Array<{ url: string; body: unknown }> = [];
  const impl = async (url: string, init?: { body?: string }) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    return { ok: status >= 200 && status < 300, status, text: async () => body };
  };
  return { calls, impl };
}

const base = { apiKey: "k", sessionId: "sess_1", customer: "201112722809" };

describe("the typing switch", () => {
  it("is off unless the row says on", () => {
    expect(readPresenceSettings(null)).toEqual({ typing: false });
    expect(readPresenceSettings({ send_typing: false })).toEqual({ typing: false });
    expect(readPresenceSettings({ send_typing: true })).toEqual({ typing: true });
  });
});

describe("the typing indicator", () => {
  it("posts the body the live API accepts, once", async () => {
    const { calls, impl } = fakeFetch(200);
    expect(await showTyping({ ...base, fetchImpl: impl as never })).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("https://omdaa.com/api/v1/messages/typing");
    expect(calls[0].body).toEqual({ sessionId: "sess_1", jid: "201112722809@s.whatsapp.net" });
  });

  it("never throws and reports the first failure", async () => {
    const { impl } = fakeFetch(500, "boom");
    const failures: string[] = [];
    expect(await showTyping({ ...base, fetchImpl: impl as never, onFailure: (detail) => failures.push(detail) })).toBe(false);
    expect(failures[0]).toContain("status_500");
  });

  it("does nothing without a session or a number", async () => {
    const { calls, impl } = fakeFetch(200);
    expect(await showTyping({ ...base, sessionId: "", fetchImpl: impl as never })).toBe(false);
    expect(calls.length).toBe(0);
  });

  it("caps the call at two seconds and refreshes only past eight", () => {
    expect(PRESENCE_TIMEOUT_MS).toBe(2000);
    expect(TYPING_REFRESH_MS).toBe(8000);
  });

  it("builds the JID from a stored number", () => {
    expect(typingJid("201112722809")).toBe("201112722809@s.whatsapp.net");
    expect(typingJid("")).toBe("");
  });

  it("leaves a chat id alone instead of rebuilding it as a phone", () => {
    expect(typingJid("68187186061488@lid")).toBe("68187186061488@lid");
  });
});
