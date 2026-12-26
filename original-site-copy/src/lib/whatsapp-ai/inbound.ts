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
  "message.upsert": "message.incoming",
  "message.upserted": "message.incoming",
  "message.create": "message.incoming",
  "message.created": "message.incoming",
  "message.new": "message.incoming",
  "send_message": "message.sent",
  "send.message": "message.sent",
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
  /**
   * True when a phone number really came with the message. A chat that only
   * carries a linked identity has no phone, and the reply is then addressed
   * to the chat id rather than to digits that are not a number.
   */
  phoneKnown: boolean;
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

/**
 * The conversation a message belongs to, used to pause one customer without
 * touching anyone else. Omdaa carries the same chat id on the customer's
 * message and on the merchant's own message in that chat, so this is the only
 * key that matches both directions; the sender's number does not.
 */
export function conversationKey(message: ParsedOmdaaMessage): string {
  const chat = (message.chatJid ?? "").trim().toLowerCase();
  // A real chat id carries its WhatsApp suffix. Anything else is a phone
  // number standing in for it, and is normalised so both directions agree.
  if (chat.includes("@")) return chat;
  const phone = normalizeWhatsappNumber(chat || message.from);
  return `pn:${phone}`;
}

/**
 * Whether a number may answer at all.
 *
 * The switch belongs to a section, but a number serves every section assigned
 * to it, and the customer writing to it does not know sections exist. So the
 * number answers only when the switch is on for all of its sections: one
 * section left off is the merchant saying this number must not reply. A
 * section with no settings row has never been turned on and counts as off.
 */
export function aiEnabledForSections(
  rows: { tenant_id: string; enabled: boolean }[],
  sections: string[],
): boolean {
  if (!sections.length) return false;
  const stored = new Map(rows.map((row) => [row.tenant_id, row.enabled === true]));
  return sections.every((tenantId) => stored.get(tenantId) === true);
}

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
  | "mixed_merchants"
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
  // Providers spell the same event several ways: "MESSAGES_UPSERT",
  // "messages.upsert", "message:upsert". One spelling missing from the list
  // below is a message the bot never sees, so the name is folded to a single
  // form before it is looked up: lowercase, separators to dots, and the plural
  // "messages." to the singular the canonical names use.
  const trimmed = value.trim().toLowerCase().replace(/[\s:_-]+/g, ".");
  const folded = trimmed.startsWith("messages.") ? "message." + trimmed.slice("messages.".length) : trimmed;
  return EVENT_ALIASES[folded] ?? folded;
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

function isGroupChat(
  chatJid: string,
  message: Record<string, unknown>,
  data: Record<string, unknown>,
): boolean {
  // Omdaa marks the chat on the message itself; the JID suffix is the fallback.
  if (message["isGroup"] === true || data["isGroup"] === true || data["isGroupChat"] === true) return true;
  if (chatJid.toLowerCase().endsWith("@g.us")) return true;
  const chatType = firstString(message["chatType"], data["chatType"]).toLowerCase();
  return chatType === "group" || chatType === "groupchat";
}

function isBroadcastChat(
  chatJid: string,
  message: Record<string, unknown>,
  data: Record<string, unknown>,
): boolean {
  if (message["isBroadcast"] === true || data["isBroadcast"] === true || data["isStatus"] === true) return true;
  const lower = chatJid.toLowerCase();
  if (lower === "status@broadcast" || lower.includes("broadcast")) return true;
  return firstString(message["chatType"], data["chatType"]).toLowerCase() === "broadcast";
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

  const sender = asRecord(message["sender"]);
  const identity = asRecord(message["identity"]);

  const sessionId = firstString(
    body["sessionId"],
    data["sessionId"],
    message["sessionId"],
    body["instance"],
    data["instance"],
  );

  const messageId = firstString(
    data["messageId"],
    message["messageId"],
    message["id"],
    key["id"],
    data["id"],
  );

  // A direct chat arrives under the linked-identity form (`@lid`), so the
  // phone number has to come from the sender or the identity block. When the
  // message carries no phone at all, the chat id stands in, and the reply is
  // addressed to it: digits lifted from a linked identity are not a number
  // any provider will deliver to.
  const phoneField = firstString(
    sender["number"],
    data["senderNumber"],
    message["senderNumber"],
    identity["pnJid"],
    key["remoteJidAlt"],
  );
  const phoneKnown =
    Boolean(normalizeWhatsappNumber(phoneField)) && !phoneField.trim().toLowerCase().endsWith("@lid");
  const from = normalizeWhatsappNumber(
    phoneKnown
      ? phoneField
      : firstString(
          key["remoteJid"],
          message["remoteJid"],
          data["from"],
          message["from"],
          data["chatId"],
          data["to"],
          message["to"],
          phoneField,
        ),
  );

  const chatJid = firstString(
    message["remoteJid"],
    key["remoteJid"],
    key["remoteJidAlt"],
    data["chatId"],
    data["remoteJid"],
    data["senderNumber"],
    data["from"],
    data["to"],
    message["to"],
  );

  const text = firstString(
    content["text"],
    typeof data["message"] === "string" ? data["message"] : "",
    data["body"],
    data["text"],
    message["text"],
    message["body"],
    message["conversation"],
    asRecord(message["extendedTextMessage"])["text"],
    wire["conversation"],
    asRecord(wire["extendedTextMessage"])["text"],
  );

  const fromMe =
    message["fromMe"] === true ||
    data["fromMe"] === true ||
    key["fromMe"] === true;

  return {
    event,
    sessionId,
    messageId,
    from,
    phoneKnown,
    text,
    chatJid,
    fromMe,
    isGroup: isGroupChat(chatJid, message, data),
    isBroadcast: isBroadcastChat(chatJid, message, data),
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
    /**
     * True only when the sections sharing this number belong to different
     * merchant accounts. Sections of one merchant answer together: the
     * customer wrote to one number and does not know sections exist.
     */
    mixedMerchants: boolean;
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
  if (state.mixedMerchants) {
    // One number serving two merchants cannot say which business a customer
    // wrote to, and answering with both would mix two businesses' data.
    return { action: "ignore", reason: "mixed_merchants" };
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
