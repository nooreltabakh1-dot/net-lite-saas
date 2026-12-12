import { describe, expect, it } from "vitest";
import {
  normalizeOmdaaWebhookV2Timestamp,
  omdaaWebhookV2HmacHex,
  omdaaWebhookV2PayloadFingerprint,
  parseOmdaaWebhookV2Payload,
  verifyOmdaaWebhookV2Signature,
} from "./omdaa-webhook-v2.server";

describe("Omdaa webhook v2 contract", () => {
  it("validates documented sha256-prefixed signature header", async () => {
    const secret = "local-test-secret";
    const rawBody = '{"event":"message.incoming","data":{"message":"hello"}}';
    const signature = await omdaaWebhookV2HmacHex(secret, rawBody);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, signature, secret)).toBe(true);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, "sha256=" + signature, secret)).toBe(true);
    expect(await verifyOmdaaWebhookV2Signature(rawBody + " ", "sha256=" + signature, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, null, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, "sha256=" + signature, "")).toBe(false);
  });

  it("normalizes numeric millisecond and ISO timestamps", () => {
    expect(normalizeOmdaaWebhookV2Timestamp(1797111265736)).toBe("2026-12-12T21:34:25.736Z");
    expect(normalizeOmdaaWebhookV2Timestamp("2026-12-12T21:34:27.500Z")).toBe("2026-12-12T21:34:27.500Z");
    expect(normalizeOmdaaWebhookV2Timestamp("yesterday")).toBeNull();
  });

  it("accepts all documented event names", () => {
    for (const event of [
      "message.received", "message.incoming", "message.sent", "message.delivered", "message.read",
      "session.connected", "session.disconnected", "group.created", "group.updated",
    ]) {
      expect(parseOmdaaWebhookV2Payload({ event, data: { timestamp: "2025-01-15T12:00:00Z" } })?.event).toBe(event);
    }
    expect(parseOmdaaWebhookV2Payload({ event: "not.real", data: {} })).toBeNull();
  });

  it("parses documented message.received envelope with the merchant session", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      event: "message.received",
      sessionId: "sess_a1b2c3d4e5",
      timestamp: "2026-12-12T22:00:00.000Z",
      data: {
        id: "3EB0C767D26A8B45", from: "201012345678@s.whatsapp.net",
        senderNumber: "201012345678", pushName: "أحمد محمد", type: "text",
        message: "السلام عليكم", fromMe: false,
      },
    });
    expect(parsed?.event).toBe("message.received");
    expect(parsed?.sessionId).toBe("sess_a1b2c3d4e5");
    expect(parsed?.data["senderNumber"]).toBe("201012345678");
    expect(parsed?.data["fromMe"]).toBe(false);
  });

  it("parses documented incoming message envelope", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      event: "message.incoming",
      data: {
        messageId: "msg_123", from: "966501234567", message: "مرحبا",
        timestamp: "2025-01-15T12:00:00Z",
      },
    });
    expect(parsed?.event).toBe("message.incoming");
    expect(parsed?.data["from"]).toBe("966501234567");
    expect(parsed?.timestamp).toBe("2025-01-15T12:00:00.000Z");
  });

  it("continues accepting the three full body samples previously supplied", () => {
    const chats = { sessionId: "outer", userId: "provider-user", chats: [], timestamp: 1797111265727 };
    const contacts = { sessionId: "outer", userId: "provider-user", contacts: [], timestamp: 1797111265736 };
    const message = {
      sessionId: "outer", userId: "provider-user",
      message: { sessionId: "inner", messageId: "message-1", fromMe: false, content: { text: "Hi" } },
      from: "201000000000@s.whatsapp.net", sender: "Customer", type: "received",
      timestamp: "2026-12-12T21:34:27.500Z",
    };
    expect(parseOmdaaWebhookV2Payload(chats)?.event).toBe("chats.sync");
    expect(parseOmdaaWebhookV2Payload(contacts)?.event).toBe("contacts.sync");
    expect(parseOmdaaWebhookV2Payload(message)?.event).toBe("message.received");
  });

  it("fingerprints exact raw bytes for duplicate detection", async () => {
    const rawBody = '{"event":"session.connected"}';
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).toBe(await omdaaWebhookV2PayloadFingerprint(rawBody));
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).not.toBe(await omdaaWebhookV2PayloadFingerprint(rawBody + " "));
  });
});
