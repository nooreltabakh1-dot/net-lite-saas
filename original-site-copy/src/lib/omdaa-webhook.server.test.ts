import { describe, expect, it } from "vitest";
import {
  extractOmdaaFromJid,
  extractOmdaaMessageText,
  isOmdaaIncomingMessageEvent,
  isOmdaaIncomingTextMessage,
  isOmdaaSessionConnected,
  isOmdaaSessionLifecycleEvent,
  normalizeOmdaaEventName,
  omdaaWebhookHmacHex,
  parseOmdaaWebhookPayload,
  verifyOmdaaWebhookSignature,
} from "./omdaa-webhook.server";

describe("omdaa webhook", () => {
  it("accepts only the documented event names", () => {
    expect(normalizeOmdaaEventName("message:received")).toBe("message:received");
    expect(isOmdaaIncomingMessageEvent("message.received")).toBe(true);
    expect(isOmdaaIncomingMessageEvent("message.incoming")).toBe(false);
    expect(isOmdaaIncomingMessageEvent("message:received")).toBe(false);
    expect(isOmdaaSessionLifecycleEvent("session.connected")).toBe(true);
    expect(isOmdaaSessionLifecycleEvent("session:open")).toBe(false);
    expect(isOmdaaSessionConnected("session.disconnected")).toBe(false);
    expect(isOmdaaSessionConnected("session.connected")).toBe(true);
  });

  it("verifies only X-Omdaa-Signature as raw HMAC-SHA256 hex", async () => {
    const secret = "webhook-secret";
    const raw = JSON.stringify({
      event: "message.received",
      data: { messageId: "m1", from: "201112722809", message: "مرحبا" },
    });
    const hex = await omdaaWebhookHmacHex(secret, raw);
    expect(await verifyOmdaaWebhookSignature(raw, hex, secret)).toBe(true);
    expect(await verifyOmdaaWebhookSignature(raw, `sha256=${hex}`, secret)).toBe(false);
    expect(await verifyOmdaaWebhookSignature(raw, `${hex}x`, secret)).toBe(false);
    expect(await verifyOmdaaWebhookSignature(raw, null, secret)).toBe(false);
    expect(await verifyOmdaaWebhookSignature(raw, hex, "")).toBe(false);
  });

  it("parses official incoming payload fields", () => {
    const parsed = parseOmdaaWebhookPayload({
      event: "message.received",
      timestamp: "2026-12-10T12:00:00.000Z",
      userId: "user_123",
      sessionId: "sess_root",
      data: { messageId: "msg_123", from: "966501234567", message: "Hello" },
    });
    expect(parsed.sessionId).toBe("sess_root");
    expect(parsed.timestamp).toBe("2026-12-10T12:00:00.000Z");
    expect(parsed.userId).toBe("user_123");
    expect(extractOmdaaMessageText(parsed.data)).toBe("Hello");
    expect(extractOmdaaFromJid(parsed.data)).toBe("966501234567");
    expect(isOmdaaIncomingTextMessage({ ...parsed.data, type: "chat" }, "966501234567")).toBe(true);
    expect(isOmdaaIncomingTextMessage({ ...parsed.data, type: "image" }, "966501234567")).toBe(false);
  });

});