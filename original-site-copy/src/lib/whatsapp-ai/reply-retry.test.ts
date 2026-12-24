import { afterEach, describe, expect, it, vi } from "vitest";
import { generateReply } from "./reply.server";

const config = { apiKey: "k", model: "primary-model", chain: ["primary-model", "fallback-model", "third-model"], sections: [], packages: [] };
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

  it("tries three times before giving up", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return { ok: false, status: 503, text: async () => '{"error":{"message":"model is overloaded"}}' } as unknown as Response;
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(calls).toBe(3);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.detail).toContain("model is overloaded");
  });

  it("reports the provider's own words when every attempt fails", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("The operation was aborted due to timeout");
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ detail: "The operation was aborted due to timeout" });
  });

  it("names a provider status instead of a generic failure", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 429, text: async () => "" }) as unknown as Response);
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result).toMatchObject({ ok: false, detail: "gemini_status_429" });
  });
});

describe("fallback model", () => {
  it("switches to the fallback model as soon as the primary answers 503", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      if (String(url).includes("primary-model")) {
        return { ok: false, status: 503, text: async () => '{"error":{"message":"model is overloaded"}}' } as unknown as Response;
      }
      return replyBody("أهلاً بيك");
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result).toEqual({ ok: true, reply: "أهلاً بيك" });
    expect(seen[0]).toContain("primary-model");
    expect(seen[1]).toContain("fallback-model");
  });

  it("switches to the fallback model after a timeout too", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      if (String(url).includes("primary-model")) throw new Error("The operation was aborted due to timeout");
      return replyBody("تمام");
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result).toEqual({ ok: true, reply: "تمام" });
    expect(seen[1]).toContain("fallback-model");
  });

  it("keeps trying the only model when no chain is configured", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(String(url));
      return { ok: false, status: 503, text: async () => "" } as unknown as Response;
    });
    const result = await generateReply({ ...config, chain: [] }, conversation, "مرحبا");
    expect(result.ok).toBe(false);
    expect(seen.every((url) => url.includes("primary-model"))).toBe(true);
    expect(seen.length).toBe(4);
  });
});

describe("the model chain", () => {
  it("walks the chain in order and answers on the first model that works", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      const name = String(url).includes("third-model") ? "third" : String(url).includes("fallback-model") ? "fallback" : "primary";
      seen.push(name);
      if (name === "third") return replyBody("أهلاً");
      return { ok: false, status: 503, text: async () => '{"error":{"message":"model is overloaded"}}' } as unknown as Response;
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result).toEqual({ ok: true, reply: "أهلاً" });
    expect(seen).toEqual(["primary", "fallback", "third"]);
  });

  it("stops at the end of the chain and reports the last provider sentence", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return { ok: false, status: 503, text: async () => "overloaded" } as unknown as Response;
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result.ok).toBe(false);
    expect(calls).toBe(3);
    if (!result.ok) expect(result.detail).toContain("overloaded");
  });
});
