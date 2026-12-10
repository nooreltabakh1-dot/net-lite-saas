import { describe, expect, it } from "vitest";
import {
  extractOmdaaFromJid,
  extractOmdaaMessageText,
  isOmdaaIncomingMessageEvent,
  isOmdaaIncomingTextMessage,
  isOmdaaSessionConnected,
  isOmdaaSessionLifecycleEvent,
  isOmdaaWebhookTimestampFresh,
  normalizeOmdaaEventName,
  omdaaWebhookHmacHex,
  parseOmdaaWebhookPayload,
  verifyOmdaaWebhookSignature,
  verifyOmdaaWebhookSignatures,
} from "./omdaa-webhook.server";

describe("omdaa webhook", () => {
  it("normalizes colon event names", () => {
    expect(normalizeOmdaaEventName("message:received")).toBe("message.received");
    expect(isOmdaaIncomingMessageEvent("message.incoming")).toBe(true);
    expect(isOmdaaIncomingMessageEvent("message:received")).toBe(true);
    expect(isOmdaaSessionLifecycleEvent("session:open")).toBe(true);
    expect(isOmdaaSessionConnected("session:close")).toBe(false);
    expect(isOmdaaSessionConnected("session.connected")).toBe(true);
  });

  it("verifies sha256= signature per Omdaa docs", async () => {
    const secret = "webhook-secret";
    const raw = JSON.stringify({
      event: "message.incoming",
      data: { messageId: "m1", from: "201112722809", message: "مرحبا" },
    });
    const hex = await omdaaWebhookHmacHex(secret, raw);
    expect(await verifyOmdaaWebhookSignature(raw, `sha256=${hex}`, secret)).toBe(true);
    expect(await verifyOmdaaWebhookSignature(raw, hex, secret)).toBe(true);
    expect(await verifyOmdaaWebhookSignature(raw, `sha256=${hex}x`, secret)).toBe(false);
    expect(await verifyOmdaaWebhookSignatures(raw, [`sha256=${hex}x`, hex], secret)).toBe(true);
    expect(await verifyOmdaaWebhookSignatures(raw, [`sha256=${hex}x`, "invalid"], secret)).toBe(false);
  });

  it("parses official incoming payload fields", () => {
    const parsed = parseOmdaaWebhookPayload({
      event: "message.incoming",
      sessionId: "sess_root",
      data: { messageId: "msg_123", from: "966501234567", message: "Hello" },
    });
    expect(parsed.sessionId).toBe("sess_root");
    expect(extractOmdaaMessageText(parsed.data)).toBe("Hello");
    expect(extractOmdaaFromJid(parsed.data)).toBe("966501234567");
    expect(isOmdaaIncomingTextMessage({ ...parsed.data, type: "chat" }, "966501234567")).toBe(true);
    expect(isOmdaaIncomingTextMessage({ ...parsed.data, type: "image" }, "966501234567")).toBe(false);
  });

  it("accepts fresh webhook timestamps", () => {
    const now = 1_700_000_000_000;
    expect(isOmdaaWebhookTimestampFresh(String(now / 1000), 300, now)).toBe(true);
    expect(isOmdaaWebhookTimestampFresh(String(now / 1000 - 400), 300, now)).toBe(false);
    expect(isOmdaaWebhookTimestampFresh(null, 300, now)).toBe(true);
  });
});