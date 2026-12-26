import { describe, expect, it } from "vitest";
import {
  aiEnabledForSections,
  conversationKey,
  decideInbound,
  normalizeWhatsappNumber,
  parseOmdaaEvent,
} from "./inbound";

const connected = { connectedPhone: "201001234567", aiEnabled: true, mixedMerchants: false };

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

  it("pauses the conversation when the merchant answers by hand with the switch off", () => {
    // A merchant who replies from their phone has taken the conversation over.
    // The pause has to be written then, even while the bot's switch is off:
    // otherwise turning the switch back on answers a customer a human is
    // already holding.
    const parsed = parseOmdaaEvent(incoming({ fromMe: true, message: "أنا هرد عليه" }));
    expect(decideInbound(parsed!, { ...connected, aiEnabled: false })).toEqual({ action: "handover" });
  });

  it("does nothing at all while the merchant switch is off", () => {
    const parsed = parseOmdaaEvent(incoming());
    expect(decideInbound(parsed!, { ...connected, aiEnabled: false })).toEqual({
      action: "ignore",
      reason: "ai_disabled",
    });
  });

  it("reads the same message event however the provider spells it", () => {
    // One spelling missing from the alias list is a message the bot never sees,
    // so the name is folded before lookup: case, separators, and the plural
    // "messages." all land on the same canonical name.
    const base = { sessionId: "s", data: { messageId: "m", from: "201112223334", chatId: "201112223334", message: "hi" } };
    for (const event of ["message.incoming", "messages.upsert", "MESSAGES_UPSERT", "message.upsert", "message:upsert", "messages-upsert"]) {
      const parsed = parseOmdaaEvent({ ...base, event });
      expect(parsed, event).not.toBeNull();
      expect(parsed!.event, event).toBe("message.incoming");
    }
    // A status update is not a new message and must stay unread.
    expect(parseOmdaaEvent({ ...base, event: "messages.update" })).toBeNull();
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
    expect(decideInbound(parsed!, { ...connected, mixedMerchants: true })).toEqual({
      action: "ignore",
      reason: "mixed_merchants",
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

  it("still recognises its own reply when the echo comes back with broken spacing", () => {
    const parsed = parseOmdaaEvent(
      incoming({ fromMe: true, message: "تمام،\n\n  الحجز اتبعت   للمراجعة" }),
    );
    expect(
      decideInbound(parsed!, { ...connected, recentOwnReplies: ["تمام، الحجز اتبعت للمراجعة"] }),
    ).toEqual({ action: "ignore", reason: "own_reply" });
  });

  it("answers another business's number like any customer, so only the burst breaker stops two bots", () => {
    const parsed = parseOmdaaEvent(incoming({ from: "201000000001", message: "أهلاً" }));
    expect(decideInbound(parsed!, connected)).toEqual({ action: "reply" });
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

/**
 * The shape Omdaa really delivers, read from the provider's own stored events.
 * A direct chat arrives as a linked identity (`@lid`), the phone number sits on
 * `message.sender.number` and the group/broadcast marks are booleans on the
 * message. These cases pin that shape so the guards keep reading it correctly.
 */
describe("the payload Omdaa actually sends", () => {
  function realMessage(overrides: Record<string, unknown> = {}) {
    return {
      event: "message.received",
      sessionId: "sess_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      data: {
        sessionId: "sess_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        userId: "user_1",
        message: {
          messageId: "3EB0ABCDEF",
          remoteJid: "1111111111111111111@lid",
          fromMe: false,
          type: "text",
          content: { text: "عندكم توصيل؟" },
          key: { id: "3EB0ABCDEF", remoteJid: "1111111111111111111@lid", fromMe: false, participant: "" },
          isGroup: false,
          isBroadcast: false,
          status: "delivered",
          sender: { number: "201112223334", name: "عميل" },
          identity: {
            sourceJid: "1111111111111111111@lid",
            pnJid: "201112223334@s.whatsapp.net",
            lidJid: "1111111111111111111@lid",
          },
          ...overrides,
        },
        from: "1111111111111111111@lid",
        type: "received",
      },
    };
  }

  it("reads the customer's phone number, not the linked-identity id", () => {
    const parsed = parseOmdaaEvent(realMessage());
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({
      event: "message.received",
      messageId: "3EB0ABCDEF",
      from: "201112223334",
      text: "عندكم توصيل؟",
      isGroup: false,
      isBroadcast: false,
      fromMe: false,
    });
    expect(parsed!.sessionId).toHaveLength(69);
    expect(decideInbound(parsed!, connected)).toEqual({ action: "reply" });
  });

  it("falls back to the identity's phone JID when the sender block is absent", () => {
    const parsed = parseOmdaaEvent(realMessage({ sender: undefined }));
    expect(parsed!.from).toBe("201112223334");
  });

  it("refuses a group message by its own flag", () => {
    const parsed = parseOmdaaEvent(
      realMessage({
        isGroup: true,
        remoteJid: "120363000000000000@g.us",
        sender: undefined,
        identity: undefined,
        key: { id: "3EB0ABCDEF", remoteJid: "120363000000000000@g.us", fromMe: false, participant: "201112223334@s.whatsapp.net" },
      }),
    );
    expect(parsed!.isGroup).toBe(true);
    expect(decideInbound(parsed!, connected)).toEqual({ action: "ignore", reason: "group" });
  });

  it("refuses a broadcast by its own flag", () => {
    const parsed = parseOmdaaEvent(realMessage({ isBroadcast: true, remoteJid: "status@broadcast" }));
    expect(decideInbound(parsed!, connected)).toEqual({ action: "ignore", reason: "broadcast" });
  });

  it("treats the merchant's own message as a handover, not a reply", () => {
    const parsed = parseOmdaaEvent(realMessage({ fromMe: true }));
    expect(decideInbound(parsed!, connected)).toEqual({ action: "handover" });
  });

  it("still recognises the merchant's own number when it writes in", () => {
    const parsed = parseOmdaaEvent(realMessage({ sender: { number: "201001234567" } }));
    expect(decideInbound(parsed!, connected)).toEqual({ action: "ignore", reason: "own_number" });
  });
});

describe("conversationKey", () => {
  const chat = "120363000000000000@g.us";

  function message(fromMe: boolean, chatId: string) {
    return parseOmdaaEvent({
      event: "message.received",
      sessionId: "sess_1",
      data: {
        message: {
          messageId: fromMe ? "out-1" : "in-1",
          remoteJid: chatId,
          fromMe,
          content: { text: fromMe ? "تمام" : "عايز باقة" },
          key: { id: fromMe ? "out-1" : "in-1", remoteJid: chatId, fromMe },
          sender: { number: fromMe ? "201558919916" : "201112223334" },
        },
      },
    })!;
  }

  it("is the same for the customer's message and the merchant's reply in one chat", () => {
    expect(conversationKey(message(false, chat))).toBe(conversationKey(message(true, chat)));
  });

  it("differs between two conversations on the same number", () => {
    expect(conversationKey(message(false, chat))).not.toBe(conversationKey(message(false, "120363111111111111@g.us")));
  });

  it("keeps the phone when the message carries one", () => {
    const parsed = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "sess_1",
      data: { messageId: "m1", message: { sender: { number: "201112223334" }, key: { remoteJid: "999@lid" }, text: "أهلاً" } },
    })!;
    expect(parsed.phoneKnown).toBe(true);
    expect(parsed.from).toBe("201112223334");
  });

  it("says the phone is unknown when the chat only carries a linked identity", () => {
    const parsed = parseOmdaaEvent({
      event: "message.incoming",
      sessionId: "sess_1",
      data: { messageId: "m2", message: { key: { remoteJid: "68187186061488@lid" }, text: "أهلاً" } },
    })!;
    expect(parsed.phoneKnown).toBe(false);
    expect(parsed.from).toBe("68187186061488");
    expect(parsed.chatJid).toBe("68187186061488@lid");
  });

  it("falls back to the sender when a payload carries no chat id", () => {
    const parsed = parseOmdaaEvent({
      event: "message.received",
      sessionId: "sess_1",
      data: { messageId: "m1", from: "201112223334", message: "أهلاً" },
    })!;
    expect(conversationKey(parsed)).toBe("pn:201112223334");
  });
});

describe("aiEnabledForSections", () => {
  const sections = ["section-a", "section-b"];

  it("answers only when every section on the number has the switch on", () => {
    expect(
      aiEnabledForSections(
        [
          { tenant_id: "section-a", enabled: true },
          { tenant_id: "section-b", enabled: true },
        ],
        sections,
      ),
    ).toBe(true);
  });

  it("stays quiet when the merchant turned it off in one of his sections", () => {
    expect(
      aiEnabledForSections(
        [
          { tenant_id: "section-a", enabled: false },
          { tenant_id: "section-b", enabled: true },
        ],
        sections,
      ),
    ).toBe(false);
  });

  it("treats a section with no settings row as off", () => {
    expect(aiEnabledForSections([{ tenant_id: "section-a", enabled: true }], sections)).toBe(false);
  });

  it("ignores a row for a section that is not on this number", () => {
    expect(
      aiEnabledForSections(
        [
          { tenant_id: "section-a", enabled: true },
          { tenant_id: "section-b", enabled: true },
          { tenant_id: "someone-else", enabled: false },
        ],
        sections,
      ),
    ).toBe(true);
  });
});
