/**
 * Parsing and guard rules for inbound Omdaa (WhatsApp) webhook events.
 *
 * Everything in this module is pure: the webhook route resolves the merchant
 * session first, then these functions decide whether a message is answered,
 * ignored, or treated as the merchant taking the conversation over. There is
 * no provider call and no database write here, so the rules stay testable.
 */

/** Event names Omdaa may send for a message that arrived at a session. */
const INCOMING_EVENTS = new Set(["message.incoming", "message.received"]);

/** Event names Omdaa may send for a message that left a session. */
const OUTGOING_EVENTS = new Set(["message.sent", "message.send"]);

/** Legacy `namespace:action` aliases Omdaa has used for the same events. */
const EVENT_ALIASES: Record<string, string> = {
  // The dashboard's event picker uses these Evolution-style names; the API's
  // /webhooks/set documents the message.* names. Both must land on the same
  // rules, so the aliases map them onto the canonical ones.
  "messages.upsert": "message.incoming",
  "messages_upsert": "message.incoming",
  "send_message": "message.sent",
  "message:received": "message.received",
  "message:incoming": "message.incoming",
  "message:send": "message.sent",
  "message:sent": "message.sent",
};

export type ParsedOmdaaMessage = {
  /** Normalized event name, e.g. "message.incoming". */
  event: string;
  /** Outer provider session id: the only key used to find the merchant. */
  sessionId: string;
  /** Provider message id used for the per-merchant dedupe key. */
  messageId: string;
  /** Customer number in digits, normalized for Egypt when possible. */
  from: string;
  /** Plain text body. Empty for media-only or unsupported messages. */
  text: string;
  /** Provider chat id, used only to refuse groups and broadcasts. */
  chatJid: string;
  /** True when the message came from the merchant's own WhatsApp. */
  fromMe: boolean;
  /** True for group chats, which the bot never answers. */
  isGroup: boolean;
  /** True for status/broadcast chats, which the bot never answers. */
  isBroadcast: boolean;
};

export type InboundDecision =
  | { action: "ignore"; reason: IgnoreReason }
  | { action: "reply" }
  | { action: "handover" };

export type IgnoreReason =
  | "unsupported_event"
  | "malformed"
  | "group"
  | "broadcast"
  | "own_number"
  | "ai_disabled"
  | "shared_connection"
  | "own_reply";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function normalizeEvent(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().toLowerCase();
  return EVENT_ALIASES[trimmed] ?? trimmed;
}

/**
 * Strips the WhatsApp JID suffixes (`@s.whatsapp.net`, `@g.us`, `:12`) and
 * normalizes Egyptian numbers to the `20…` form used for storage and
 * comparison. Numbers from other countries are kept as plain digits.
 */
export function normalizeWhatsappNumber(raw: string): string {
  const local = (raw.split("@")[0] ?? "").split(":")[0] ?? "";
  const digits = local.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("20")) return digits;
  if (digits.startsWith("0")) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith("1")) return `20${digits}`;
  return digits;
}

function isGroupChat(chatJid: string, data: Record<string, unknown>): boolean {
  if (chatJid.endsWith("@g.us")) return true;
  if (data["isGroup"] === true || data["isGroupChat"] === true) return true;
  const chatType = firstString(data["chatType"], data["type"]).toLowerCase();
  return chatType === "group" || chatType === "groupchat";
}

function isBroadcastChat(chatJid: string, data: Record<string, unknown>): boolean {
  const lower = chatJid.toLowerCase();
  if (lower === "status@broadcast" || lower.includes("broadcast")) return true;
  if (data["isBroadcast"] === true || data["isStatus"] === true) return true;
  return firstString(data["chatType"], data["type"]).toLowerCase() === "broadcast";
}

/**
 * Reads one Omdaa webhook body into the fields the bot needs, accepting the
 * documented flat shape and the nested Evolution-style shape.
 * Returns null when the body is not a message event at all.
 */
export function parseOmdaaEvent(raw: unknown): ParsedOmdaaMessage | null {
  const body = asRecord(raw);
  if (!Object.keys(body).length) return null;

  const data = asRecord(body["data"]);
  const message = asRecord(data["message"] ?? body["message"]);
  // Evolution-style payloads put the key beside the message, not inside it.
  const key = asRecord(data["key"] ?? message["key"]);
  const content = asRecord(message["content"]);
  const wire = asRecord(message["message"]);

  const event = normalizeEvent(body["event"] ?? data["event"]);
  if (!INCOMING_EVENTS.has(event) && !OUTGOING_EVENTS.has(event)) return null;

  const sessionId = firstString(
    body["sessionId"],
    data["sessionId"],
    body["instance"],
    data["instance"],
  );

  const messageId = firstString(
    data["messageId"],
    data["id"],
    message["messageId"],
    message["id"],
    key["id"],
  );

  const from = normalizeWhatsappNumber(
    firstString(
      data["senderNumber"],
      data["from"],
      message["senderNumber"],
      message["from"],
      key["remoteJidAlt"],
      key["remoteJid"],
      data["chatId"],
      data["to"],
      message["to"],
    ),
  );

  const chatJid = firstString(
    key["remoteJidAlt"],
    key["remoteJid"],
    data["chatId"],
    data["remoteJid"],
    data["senderNumber"],
    data["from"],
    data["to"],
    message["to"],
  );

  const text = firstString(
    typeof data["message"] === "string" ? data["message"] : "",
    data["body"],
    data["text"],
    message["text"],
    message["body"],
    content["text"],
    message["conversation"],
    asRecord(message["extendedTextMessage"])["text"],
    wire["conversation"],
    asRecord(wire["extendedTextMessage"])["text"],
  );

  const fromMe =
    data["fromMe"] === true ||
    message["fromMe"] === true ||
    key["fromMe"] === true;

  return {
    event,
    sessionId,
    messageId,
    from,
    text,
    chatJid,
    fromMe,
    isGroup: isGroupChat(chatJid, data),
    isBroadcast: isBroadcastChat(chatJid, data),
  };
}

/**
 * Applies the bot's guard rules in a fixed order. The merchant's session and
 * switch state are supplied by the route so this stays a pure decision.
 */
export function decideInbound(
  message: ParsedOmdaaMessage,
  state: {
    /** Digits of the number connected to the session, normalized the same way. */
    connectedPhone: string;
    /** True only when this merchant's single on/off switch is on. */
    aiEnabled: boolean;
    /** True when the provider session is assigned to more than one section. */
    sharedConnection: boolean;
    /**
     * Bodies of replies this bot sent to this customer recently, normalized.
     * Omdaa reports an API send back as a from-me message on the same session,
     * so without this the bot would read its own reply as the merchant taking
     * over and pause the conversation it just answered.
     */
    recentOwnReplies?: string[];
  },
): InboundDecision {
  const isIncoming = INCOMING_EVENTS.has(message.event);
  if (!isIncoming && !OUTGOING_EVENTS.has(message.event)) {
    return { action: "ignore", reason: "unsupported_event" };
  }
  if (!message.sessionId || !message.messageId || !message.from) {
    return { action: "ignore", reason: "malformed" };
  }
  if (message.isGroup) {
    return { action: "ignore", reason: "group" };
  }
  if (message.isBroadcast) {
    return { action: "ignore", reason: "broadcast" };
  }
  if (state.connectedPhone && message.from === normalizeWhatsappNumber(state.connectedPhone)) {
    return { action: "ignore", reason: "own_number" };
  }
  if (!state.aiEnabled) {
    return { action: "ignore", reason: "ai_disabled" };
  }
  if (state.sharedConnection) {
    // One number serving two sections cannot say which merchant a customer
    // wrote to, so the bot stays out of shared connections.
    return { action: "ignore", reason: "shared_connection" };
  }
  if (message.fromMe) {
    const normalized = message.text.replace(/\s+/g, " ").trim();
    if (normalized && (state.recentOwnReplies ?? []).some((reply) => reply.replace(/\s+/g, " ").trim() === normalized)) {
      return { action: "ignore", reason: "own_reply" };
    }
    // A message the merchant sent from their own WhatsApp means a human is in
    // the conversation: hand the customer over instead of answering.
    return { action: "handover" };
  }
  if (!isIncoming) {
    // An API send we did not record is not a merchant reply.
    return { action: "ignore", reason: "unsupported_event" };
  }
  if (!message.text) {
    // Media-only messages get no AI answer; a human reads them instead.
    return { action: "ignore", reason: "malformed" };
  }
  return { action: "reply" };
}
