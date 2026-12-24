import { describe, expect, it } from "vitest";
import { decideInbound, normalizeWhatsappNumber, parseOmdaaEvent } from "./inbound";

const connected = { connectedPhone: "201001234567", aiEnabled: true, sharedConnection: false };

function incoming(overrides: Record<string, unknown> = {}) {
  return {
    event: "message.incoming",
    sessionId: "sess_1",
    data: {
      messageId: "msg_1",
      from: "201112223334",
      message: "السلام عليكم",
      timestamp: "2026-12-24T12:00:00Z",
      ...overrides,
    },
  };
}

describe("parseOmdaaEvent", () => {
  it("reads the documented flat payload", () => {
    const parsed = parseOmdaaEvent(incoming());
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      event: "message.incoming",
      sessionId: "sess_1",
      messageId: "msg_1",
      from: "201112223334",
      text: "السلام عليكم",
      fromMe: false,
    });
  });

  it("reads the nested Evolution-style payload and its JIDs", () => {
    const parsed = parseOmdaaEvent({
      event: "message:received",
      sessionId: "sess_2",
      data: {
        message: {
          key: { id: "abc", remoteJid: "201112223334@s.whatsapp.net", fromMe: false },
          message: { conversation: "عايز أعرف السعر" },
        },
      },
    });
    expect(parsed).toMatchObject({
      event: "message.received",
      sessionId: "sess_2",
      messageId: "abc",
      from: "201112223334",
      text: "عايز أعرف السعر",
      fromMe: false,
      isGroup: false,
    });
  });

  it("marks a group chat and a broadcast chat", () => {
    const group = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "sess_1",
      data: { messageId: "m", from: "120363", chatId: "120363@g.us", message: "hi" },
    });
    expect(group?.isGroup).toBe(true);
    const broadcast = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "sess_1",
      data: { messageId: "m2", from: "201112223334", chatId: "status@broadcast", message: "hi" },
    });
    expect(broadcast?.isBroadcast).toBe(true);
  });

  it("reads a dashboard MESSAGES_UPSERT delivery", () => {
    const parsed = parseOmdaaEvent({
      event: "MESSAGES_UPSERT",
      sessionId: "sess_3",
      data: {
        key: { id: "3EB0", remoteJid: "201112223334@s.whatsapp.net", fromMe: false },
        message: { conversation: "عندكم توصيل؟" },
      },
    });
    expect(parsed).toMatchObject({
      event: "message.incoming",
      sessionId: "sess_3",
      messageId: "3EB0",
      from: "201112223334",
      text: "عندكم توصيل؟",
      fromMe: false,
    });
  });

  it("returns null for events the bot never handles", () => {
    expect(parseOmdaaEvent({ event: "session.connected", sessionId: "s" })).toBeNull();
    expect(parseOmdaaEvent(null)).toBeNull();
    expect(parseOmdaaEvent({})).toBeNull();
  });
});

describe("normalizeWhatsappNumber", () => {
  it("normalizes Egyptian shapes to 20…", () => {
    expect(normalizeWhatsappNumber("01001234567")).toBe("201001234567");
    expect(normalizeWhatsappNumber("+20 100 123 4567")).toBe("201001234567");
    expect(normalizeWhatsappNumber("1001234567")).toBe("201001234567");
    expect(normalizeWhatsappNumber("201001234567@s.whatsapp.net")).toBe("201001234567");
    expect(normalizeWhatsappNumber("201001234567:12@s.whatsapp.net")).toBe("201001234567");
  });
});

describe("decideInbound guards", () => {
  it("answers a normal customer message when the switch is on", () => {
    const parsed = parseOmdaaEvent(incoming());
    expect(parsed).not.toBeNull();
    expect(decideInbound(parsed!, connected)).toEqual({ action: "reply" });
  });

  it("does nothing at all while the merchant switch is off", () => {
    const parsed = parseOmdaaEvent(incoming());
    expect(decideInbound(parsed!, { ...connected, aiEnabled: false })).toEqual({
      action: "ignore",
      reason: "ai_disabled",
    });
  });

  it("refuses groups and broadcasts", () => {
    const group = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "s",
      data: { messageId: "m", from: "201112223334", chatId: "120363@g.us", message: "hi" },
    });
    expect(decideInbound(group!, connected)).toEqual({ action: "ignore", reason: "group" });
    const broadcast = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "s",
      data: { messageId: "m", from: "201112223334", chatId: "status@broadcast", message: "hi" },
    });
    expect(decideInbound(broadcast!, connected)).toEqual({ action: "ignore", reason: "broadcast" });
  });

  it("never answers the merchant's own number", () => {
    const parsed = parseOmdaaEvent(incoming({ from: "01001234567" }));
    expect(decideInbound(parsed!, connected)).toEqual({ action: "ignore", reason: "own_number" });
  });

  it("keeps the bot out of a session shared by two sections", () => {
    const parsed = parseOmdaaEvent(incoming());
    expect(decideInbound(parsed!, { ...connected, sharedConnection: true })).toEqual({
      action: "ignore",
      reason: "shared_connection",
    });
  });

  it("treats a merchant message from their phone as a handover", () => {
    const parsed = parseOmdaaEvent(incoming({ fromMe: true, message: "أنا هرد عليه" }));
    expect(decideInbound(parsed!, connected)).toEqual({ action: "handover" });
  });

  it("treats a merchant send event as a handover", () => {
    const parsed = parseOmdaaEvent({
      event: "message.sent",
      sessionId: "s",
      data: { messageId: "m", to: "201112223334", fromMe: true, message: "تمام" },
    });
    expect(parsed).not.toBeNull();
    expect(decideInbound(parsed!, connected)).toEqual({ action: "handover" });
  });

  it("ignores the bot's own reply echoed back as a from-me message", () => {
    const parsed = parseOmdaaEvent(incoming({ fromMe: true, message: "أهلاً بيك، السعر 200 جنيه" }));
    expect(
      decideInbound(parsed!, { ...connected, recentOwnReplies: ["أهلاً بيك،  السعر 200 جنيه"] }),
    ).toEqual({ action: "ignore", reason: "own_reply" });
  });

  it("ignores an API send it has no record of", () => {
    const parsed = parseOmdaaEvent({
      event: "message.sent",
      sessionId: "s",
      data: { messageId: "m", to: "201112223334", message: "تم" },
    });
    expect(decideInbound(parsed!, connected)).toEqual({ action: "ignore", reason: "unsupported_event" });
  });

  it("ignores a media-only message with no text", () => {
    const parsed = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "s",
      data: { messageId: "m", from: "201112223334", message: "" },
    });
    expect(decideInbound(parsed!, connected)).toEqual({ action: "ignore", reason: "malformed" });
  });

  it("ignores a payload without a message id", () => {
    const parsed = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "s",
      data: { from: "201112223334", message: "hi" },
    });
    expect(decideInbound(parsed!, connected)).toEqual({ action: "ignore", reason: "malformed" });
  });
});
