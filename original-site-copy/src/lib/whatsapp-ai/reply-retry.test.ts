import { afterEach, describe, expect, it, vi } from "vitest";
import { generateReply } from "./reply.server";

const config = { apiKey: "k", model: "m", sections: [], packages: [] };
const conversation: Array<{ role: string; parts: { text: string }[] }> = [];

function replyBody(text: string) {
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generateReply", () => {
  it("retries once and answers when the second attempt works", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      if (calls === 1) throw new Error("The operation was aborted due to timeout");
      return replyBody("أهلاً بيك");
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result).toEqual({ ok: true, reply: "أهلاً بيك" });
    expect(calls).toBe(2);
  });

  it("reports the provider's own words when both attempts fail", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("The operation was aborted due to timeout");
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ detail: "The operation was aborted due to timeout" });
  });

  it("names a provider status instead of a generic failure", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 429, json: async () => ({}) }) as unknown as Response);
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result).toMatchObject({ ok: false, detail: "gemini_status_429" });
  });
});
