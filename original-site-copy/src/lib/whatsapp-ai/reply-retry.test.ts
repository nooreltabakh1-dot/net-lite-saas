import { afterEach, describe, expect, it, vi } from "vitest";
import { generateReply, historyTurns } from "./reply.server";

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

describe("what the log says about a reply", () => {
  it("logs every attempt that fails, including one the provider rejected", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(" "));
    });
    vi.stubGlobal("fetch", async () => {
      return {
        ok: false,
        status: 404,
        text: async () => '{"error":{"message":"no longer available to new users"}}',
      } as unknown as Response;
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result.ok).toBe(false);
    expect(logged.length).toBe(3);
    expect(logged[0]).toContain("primary-model");
    expect(logged[0]).toContain("no longer available to new users");
    expect(logged[2]).toContain("third-model");
    spy.mockRestore();
  });

  it("names the model that answered, so a fallback is visible", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(" "));
    });
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).includes("third-model")) return replyBody("أهلاً");
      return { ok: false, status: 503, text: async () => "busy" } as unknown as Response;
    });
    const result = await generateReply(config, conversation, "مرحبا");
    expect(result.ok).toBe(true);
    expect(logged.some((line) => line.includes("answered") && line.includes("third-model"))).toBe(true);
    spy.mockRestore();
  });
});

describe("what the model sees of the conversation", () => {
  it("keeps the customer's words but drops the bot's own holding line", () => {
    // Rows arrive newest first, so the older exchange is the one listed second.
    const turns = historyTurns([
      { body: "ايه الباقة؟", reply_body: "أهلاً بيك، صاحب النشاط هيتواصل معاك في أقرب وقت." },
      { body: "تمام", reply_body: "باقات باقة العيله — تجديد يوم 1 من كل شهر:\n- 20 جيجا · 260 جنيه" },
    ]);
    expect(turns.map((turn) => turn.role)).toEqual(["user", "model", "user"]);
    expect(turns[0].parts[0].text).toBe("تمام");
    expect(turns[1].parts[0].text).toContain("20 جيجا");
    expect(turns[2].parts[0].text).toBe("ايه الباقة؟");
    expect(turns.some((turn) => turn.parts[0].text.includes("هيتواصل معاك"))).toBe(false);
  });

  it("never shows the model a message the bot decided not to answer", () => {
    // The merchant was handling these himself. Left in the thread they read as
    // questions still waiting for an answer, and the next reply would answer a
    // backlog the merchant had already dealt with.
    const turns = historyTurns([
      { body: "السلام عليكم", reply_body: "وعليكم السلام", status: "replied" },
      { body: "عايز باقة 20 جيجا", reply_body: null, status: "paused" },
      { body: "؟", reply_body: null, status: "abandoned" },
      { body: "تمام", reply_body: null, status: "skipped" },
    ]);
    const texts = turns.map((turn) => turn.parts[0].text);
    expect(texts).toEqual(["السلام عليكم", "وعليكم السلام"]);
  });
});
