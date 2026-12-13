import { afterEach, describe, expect, it, vi } from "vitest";
import { extractOmdaaV2IncomingDetails } from "./omdaa-webhook-v2-processor.server";
import {
  normalizeOmdaaWebhookV2Timestamp,
  sanitizeOmdaaWebhookDiagnostic,
  omdaaWebhookV2HmacHex,
  omdaaWebhookV2PayloadFingerprint,
  parseOmdaaWebhookV2Payload,
  verifyOmdaaWebhookV2Signature,
  diagnoseOmdaaWebhookV2Signature,
  diagnoseOmdaaWebhookV2Signatures,
  diagnoseOmdaaWebhookV2Timestamp,
  isOmdaaIncomingMessageEvent,
  getOmdaaWebhookV2PayloadDiagnostics,
  normalizeOmdaaWebhookV2Event,
  registerOmdaaWebhookV2,
} from "./omdaa-webhook-v2.server";

describe("Omdaa webhook v2 contract", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("registers exactly one account-wide webhook for all merchant sessions", async () => {
    vi.stubEnv("OMDAA_API_KEY", "test-api-key");
    vi.stubEnv("OMDAA_WEBHOOK_URL", "https://example.test/api/webhooks/omdaa-v2");
    vi.stubEnv("OMDAA_WEBHOOK_SECRET", "  test-webhook-secret \n");
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await registerOmdaaWebhookV2();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://omdaa.com/api/v1/webhooks/set");
    const requestBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(requestBody.webhookUrl).toBe("https://example.test/api/webhooks/omdaa-v2");
    expect(requestBody.events).toContain("message.incoming");
    expect(requestBody.secret).toBe("test-webhook-secret");
  });

  it("sanitizes provider registration diagnostics without leaking credentials", () => {
    expect(sanitizeOmdaaWebhookDiagnostic(
      "Invalid secret=top-secret Bearer abc123 https://omdaa.com/path?token=private",
      ["top-secret", "api-key-value"],
    )).toBe("Invalid secret=[redacted] Bearer [redacted] [provider URL]");
    expect(sanitizeOmdaaWebhookDiagnostic("  Provider\n rejected request  ")).toBe("Provider rejected request");
  });


  it("validates documented sha256-prefixed signature header", async () => {
    const secret = " local-test-secret \n";
    const rawBody = '{"event":"message.incoming","data":{"message":"hello"}}';
    const signature = await omdaaWebhookV2HmacHex(secret, rawBody);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, signature, secret)).toBe(true);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, "sha256=" + signature, secret)).toBe(true);
    expect(await verifyOmdaaWebhookV2Signature(rawBody + " ", "sha256=" + signature, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, null, secret)).toBe(false);
    expect(await verifyOmdaaWebhookV2Signature(rawBody, "sha256=" + signature, "")).toBe(false);
    expect(await diagnoseOmdaaWebhookV2Signature(rawBody, signature, secret)).toBe("valid");
    expect(await diagnoseOmdaaWebhookV2Signature(rawBody, null, secret)).toBe("signature_missing");
    expect(await diagnoseOmdaaWebhookV2Signature(rawBody, "not-a-signature", secret)).toBe("signature_format_invalid");
    expect(await diagnoseOmdaaWebhookV2Signature(rawBody + " ", signature, secret)).toBe("signature_mismatch");
    expect(await diagnoseOmdaaWebhookV2Signature(rawBody, signature, "")).toBe("secret_missing");
  });

  it("verifies HMAC over exact raw request bytes without text re-encoding", async () => {
    const secret = "local-test-secret";
    const text = '{"event":"health.check"}';
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
    const signature = await omdaaWebhookV2HmacHex(secret, bytes);
    expect(await verifyOmdaaWebhookV2Signature(bytes, signature, secret)).toBe(true);
    expect(await verifyOmdaaWebhookV2Signature(text, signature, secret)).toBe(false);
    expect(await omdaaWebhookV2PayloadFingerprint(bytes)).not.toBe(await omdaaWebhookV2PayloadFingerprint(text));
  });

  it("accepts either valid Omdaa signature header and never accepts two invalid headers", async () => {
    const secret = "local-test-secret";
    const body = '{"event":"health.check"}';
    const valid = await omdaaWebhookV2HmacHex(secret, body);
    const invalid = "0".repeat(64);
    const fallbackWins = await diagnoseOmdaaWebhookV2Signatures(body, invalid, "sha256=" + valid, secret);
    expect(fallbackWins.status).toBe("valid");
    expect(fallbackWins.acceptedHeader).toBe("X-Omdaa-Signature");
    expect(fallbackWins.primaryStatus).toBe("signature_mismatch");
    expect(fallbackWins.fallbackStatus).toBe("valid");
    const primaryWins = await diagnoseOmdaaWebhookV2Signatures(body, "sha256=" + valid, invalid, secret);
    expect(primaryWins.acceptedHeader).toBe("X-Webhook-Signature");
    const bothInvalid = await diagnoseOmdaaWebhookV2Signatures(body, invalid, invalid, secret);
    expect(bothInvalid.status).toBe("signature_mismatch");
    expect(bothInvalid.acceptedHeader).toBeNull();
  });

  it("validates webhook timestamp freshness with seconds, milliseconds and ISO forms", () => {
    const now = 1_800_000_000_000;
    expect(diagnoseOmdaaWebhookV2Timestamp(String(now / 1000), now).status).toBe("valid");
    expect(diagnoseOmdaaWebhookV2Timestamp(String(now), now).status).toBe("valid");
    expect(diagnoseOmdaaWebhookV2Timestamp(new Date(now).toISOString(), now).status).toBe("valid");
    expect(diagnoseOmdaaWebhookV2Timestamp(null, now).status).toBe("missing");
    expect(diagnoseOmdaaWebhookV2Timestamp("not-a-time", now).status).toBe("invalid");
    expect(diagnoseOmdaaWebhookV2Timestamp(String((now - 10 * 60_000) / 1000), now).status).toBe("stale");
    expect(diagnoseOmdaaWebhookV2Timestamp(String((now + 10 * 60_000) / 1000), now).status).toBe("future");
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
    expect(parseOmdaaWebhookV2Payload({ event: "health.check", timestamp: 1797123802, data: { message: "..." } })?.event).toBe("health.check");
    expect(isOmdaaIncomingMessageEvent("health.check")).toBe(false);
    expect(parseOmdaaWebhookV2Payload({ event: "not.real", data: {} })).toBeNull();
  });

  it("normalizes known colon-delimited legacy events and rejects unknown aliases", () => {
    const aliases: Array<[string, string]> = [
      ["message:received", "message.received"],
      ["message:incoming", "message.incoming"],
      ["message:send", "message.sent"],
      ["message:sent", "message.sent"],
      ["message:delivered", "message.delivered"],
      ["message:read", "message.read"],
      ["session:open", "session.connected"],
      ["session:opened", "session.connected"],
      ["session:close", "session.disconnected"],
      ["session:closed", "session.disconnected"],
      ["group:created", "group.created"],
      ["group:updated", "group.updated"],
    ];
    for (const [legacy, canonical] of aliases) {
      expect(normalizeOmdaaWebhookV2Event(legacy)).toBe(canonical);
      expect(parseOmdaaWebhookV2Payload({ event: legacy, data: {} })?.event).toBe(canonical);
    }
    expect(normalizeOmdaaWebhookV2Event("unknown:event")).toBe("unknown:event");
    expect(parseOmdaaWebhookV2Payload({ event: "unknown:event", data: {} })).toBeNull();
  });

  it("routes both current and legacy incoming message event names to processing", () => {
    expect(isOmdaaIncomingMessageEvent("message.incoming")).toBe(true);
    expect(isOmdaaIncomingMessageEvent("message.received")).toBe(true);
    expect(isOmdaaIncomingMessageEvent("message.sent")).toBe(false);
  });

  it("extracts the trusted outer session ID for lifecycle events", () => {
    expect(parseOmdaaWebhookV2Payload({
      event: "session.connected",
      data: { sessionId: "session-from-data" },
    })?.sessionId).toBe("session-from-data");
    expect(parseOmdaaWebhookV2Payload({
      event: "session.disconnected",
      sessionId: "session-from-root",
      data: {},
    })?.sessionId).toBe("session-from-root");
  });

  it("recognizes Omdaa root-level connection close lifecycle payload without event", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      sessionId: "sess_lifecycle_123",
      userId: "provider-user",
      connection: "close",
      lastDisconnect: {
        error: {
          output: {
            statusCode: 428,
            payload: {
              statusCode: 428,
              error: "Precondition Required",
              message: "Connection Terminated by Server",
            },
          },
        },
        date: "2026-12-13T16:52:42.896Z",
      },
      timestamp: 1797180762896,
    });
    expect(parsed?.event).toBe("session.disconnected");
    expect(parsed?.sessionId).toBe("sess_lifecycle_123");
    expect(parsed?.userId).toBe("provider-user");
    expect(parsed?.timestamp).toBe(new Date(1797180762896).toISOString());
    expect(parsed?.data.connection).toBe("close");
  });

  it("recognizes root-level connection open lifecycle payload without event", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      sessionId: "sess_lifecycle_123",
      connection: "open",
      timestamp: 1797180762896,
    });
    expect(parsed?.event).toBe("session.connected");
    expect(parsed?.sessionId).toBe("sess_lifecycle_123");
  });

  it("uses Omdaa root instance as a fallback session identifier", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      event: "message.received",
      instance: "sess_from_instance_123",
      data: {
        messageId: "message-instance-1",
        from: "201012345678",
        body: "مرحبا",
      },
    });
    expect(parsed?.event).toBe("message.received");
    expect(parsed?.sessionId).toBe("sess_from_instance_123");
  });

  it("does not use a nested message instance or session ID for tenant routing", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      event: "message.received",
      data: {
        message: { sessionId: "nested-session", instance: "nested-instance", messageId: "m1" },
      },
    });
    expect(parsed?.sessionId).toBeNull();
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

  it("never derives tenant routing from a nested message sessionId", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      event: "message.received",
      data: {
        message: { sessionId: "nested-untrusted-session", messageId: "m1" },
        from: "201000000000",
      },
    });
    expect(parsed?.sessionId).toBeNull();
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

  it("recognizes the Omdaa API test delivery without treating it as a real event", () => {
    const parsed = parseOmdaaWebhookV2Payload({
      message: "This is a test webhook from Omdaa API",
      timestamp: "2026-12-13T00:28:56.480Z",
      note: "Test delivery does not require a connected WhatsApp session",
    });
    expect(parsed?.event).toBe("webhook.test");
    expect(parsed?.timestamp).toBe("2026-12-13T00:28:56.480Z");
    expect(parsed?.sessionId).toBeNull();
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
    expect(parseOmdaaWebhookV2Payload(message)?.sessionId).toBe("outer");
  });

  it("extracts a documented incoming text message using the outer session payload", () => {
    expect(extractOmdaaV2IncomingDetails({
      id: "3EB0C767D26A8B45",
      from: "201012345678@s.whatsapp.net",
      senderNumber: "201012345678",
      message: "السلام عليكم",
      fromMe: false,
    })).toEqual({
      messageId: "3EB0C767D26A8B45",
      from: "201012345678",
      text: "السلام عليكم",
      fromMe: false,
    });
  });

  it("supports the supplied full-body Baileys-style sample without using its nested session id", () => {
    expect(extractOmdaaV2IncomingDetails({
      message: {
        sessionId: "nested-session-must-not-route-tenant",
        messageId: "message-1",
        fromMe: false,
        content: { text: "مرحبا" },
      },
      from: "201000000000@s.whatsapp.net",
      type: "received",
    })).toMatchObject({ messageId: "message-1", from: "201000000000", text: "مرحبا" });
  });

  it("extracts legacy per-session webhook text from data.body", () => {
    expect(extractOmdaaV2IncomingDetails({
      id: "legacy-message-1",
      from: "201012345678@s.whatsapp.net",
      body: "رسالة من عميل",
      type: "chat",
    })).toEqual({
      messageId: "legacy-message-1",
      from: "201012345678",
      text: "رسالة من عميل",
      fromMe: false,
    });
  });

  it("accepts Omdaa's documented incoming example when fromMe is omitted", () => {
    expect(extractOmdaaV2IncomingDetails({
      messageId: "msg_123",
      from: "966501234567",
      message: "مرحبا",
      timestamp: "2025-01-15T12:00:00Z",
    })).toEqual({
      messageId: "msg_123",
      from: "966501234567",
      text: "مرحبا",
      fromMe: false,
    });
  });

  it("uses the phone JID and nested message text when Omdaa supplies a Baileys-style key", () => {
    expect(extractOmdaaV2IncomingDetails({
      message: {
        key: {
          id: "message-2",
          remoteJid: "131653649318091@lid",
          remoteJidAlt: "201112722809@s.whatsapp.net",
          fromMe: false,
        },
        message: { conversation: "السلام عليكم" },
      },
    })).toMatchObject({
      messageId: "message-2",
      from: "201112722809",
      text: "السلام عليكم",
      fromMe: false,
    });
  });

  it("rejects outgoing messages to prevent reply loops", () => {
    expect(extractOmdaaV2IncomingDetails({
      id: "outgoing-1", from: "201012345678", message: "hello", fromMe: true,
    })).toBeNull();
  });

  it("fingerprints exact raw bytes for duplicate detection", async () => {
    const rawBody = '{"event":"session.connected"}';
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).toBe(await omdaaWebhookV2PayloadFingerprint(rawBody));
    expect(await omdaaWebhookV2PayloadFingerprint(rawBody)).not.toBe(await omdaaWebhookV2PayloadFingerprint(rawBody + " "));
  });
});
