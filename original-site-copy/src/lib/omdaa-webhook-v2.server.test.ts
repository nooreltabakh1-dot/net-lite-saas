import { describe, expect, it } from "vitest";
import {
  normalizeOmdaaWebhookV2Timestamp,
  omdaaWebhookV2HmacHex,
  omdaaWebhookV2PayloadFingerprint,
  parseOmdaaWebhookV2Payload,
  verifyOmdaaWebhookV2Signature,
} from "./omdaa-webhook-v2.server";

describe("fresh Omdaa webhook v2 contract", () => {
  it("verifies HMAC-SHA256 against the exact raw body", async () => {
    const secret = "local-test-secret";
    const rawBody = '{"sessionId":"s1","userId":"u1","timestamp":1797111265736,"contacts":[]}';
    const signature = await omdaaWebhookV2HmacHex(secret, rawBody);

    expect(await verifyOmdaaWebhookV2Signature(rawBody, signature, secret)).toBe(true);
    expect(await verifyOmdaaWebhookV2Signature(rawBody + " ", signature, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, null, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, "sha256=" + signature, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, signature, "")).toBe(false);
  });

  it("normalizes numeric millisecond and ISO timestamps", () => {
    expect(normalizeOmdaaWebhookV2Timestamp(1797111265736)).toBe("2026-12-12T21:34:25.736Z");
    expect(normalizeOmdaaWebhookV2Timestamp("2026-12-12T21:34:27.500Z")).toBe("2026-12-12T21:34:27.500Z");
    expect(normalizeOmdaaWebhookV2Timestamp("yesterday")).toBeNull();
    expect(normalizeOmdaaWebhookV2Timestamp("2026-12-12")).toBeNull();
  });

  it("classifies the three supplied full request body shapes", () => {
    const chats = {
      sessionId: "outer-session",
      userId: "provider-user",
      chats: [{ id: "chat@lid", messages: [] }],
      timestamp: 1797111265727,
    };
    const contacts = {
      sessionId: "outer-session",
      userId: "provider-user",
      contacts: [{ id: "chat@lid", notify: "Merchant" }],
      timestamp: 1797111265736,
    };
    const message = {
      sessionId: "outer-session",
      userId: "provider-user",
      message: {
        sessionId: "internal-session",
        userId: "provider-user",
        messageId: "message-1",
        fromMe: false,
        type: "text",
        content: { text: "Hello" },
        sender: { number: "201000000000", name: "Customer" },
      },
      from: "201000000000@s.whatsapp.net",
      sender: "Customer",
      type: "received",
      timestamp: "2026-12-12T21:34:27.500Z",
    };

    expect(parseOmdaaWebhookV2Payload(chats)?.event).toBe("chats.sync");
    expect(parseOmdaaWebhookV2Payload(contacts)?.event).toBe("contacts.sync");
    expect(parseOmdaaWebhookV2Payload(message)?.event).toBe("message.received");
    expect(parseOmdaaWebhookV2Payload({ ...message, type: "sent" })).toBeNull();
  });

  it("requires the external session and user identifiers", () => {
    expect(parseOmdaaWebhookV2Payload({
      userId: "u1",
      timestamp: 1797111265736,
      contacts: [],
    })).toBeNull();
  });

  it("fingerprints identical raw payloads consistently and distinguishes changed bytes", async () => {
    const rawBody = '{"sessionId":"s1","userId":"u1","timestamp":1797111265736,"contacts":[]}';
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).toBe(
      await omdaaWebhookV2PayloadFingerprint(rawBody),
    );
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).not.toBe(
      await omdaaWebhookV2PayloadFingerprint(rawBody + " "),
    );
  });
});
