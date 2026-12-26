/**
 * Every event Omdaa can deliver, and the decision the receiver makes for each.
 *
 * The list is the provider's own event picker (`/dashboard/webhooks`), which is
 * the thing that decides what the account webhook may send. It is copied here
 * in full on purpose: the receiver used to answer 200 and store nothing for any
 * delivery whose event name it did not recognise, so a single name missing from
 * the code was a bot that silently answered nothing. Now every name the
 * provider offers has a decision written next to it, an unknown name is logged
 * with its own name and body shape, and `events.test.ts` fails as soon as a
 * catalogued event is left without a decision.
 *
 * The other half of the same bug: the provider silently drops event names it
 * does not have, and `POST /webhooks/set` replaces the whole subscription. So a
 * registration that asks for one invented name ("message.incoming") leaves the
 * account webhook subscribed to nothing inbound. `WEBHOOK_SUBSCRIPTIONS` below
 * is checked against this catalogue by the same test.
 */

export type EventAction =
  /** A customer message: parsed, stored and answered. */
  | "incoming"
  /** A message that left the session: the bot's echo or the merchant's own. */
  | "outgoing"
  /** Known, and deliberately not a message: acknowledged and logged by name. */
  | "ignored";

export type CataloguedEvent = {
  /** The provider's spelling, as its dashboard lists it. */
  readonly name: string;
  readonly action: EventAction;
  /** Canonical name the parser reports for a message event. */
  readonly canonical?: string;
  /** Why an ignored event is acknowledged and dropped, in one word. */
  readonly reason?: string;
};

/**
 * The provider's catalogue, verbatim, plus two names it sends but does not
 * list: `health.check` (a keep-alive seen in production) and our own canonical
 * `message.incoming`, which the parser reports and the logs use.
 */
export const OMDAA_EVENTS: readonly CataloguedEvent[] = [
  // Inbound messages.
  { name: "MESSAGES_UPSERT", action: "incoming", canonical: "message.incoming" },
  { name: "message.received", action: "incoming", canonical: "message.received" },
  { name: "message.incoming", action: "incoming", canonical: "message.incoming" },
  // Outbound messages: the bot's own echo, and the merchant typing from their
  // phone. Both go through the guard rules, which is how a human takes over.
  { name: "SEND_MESSAGE", action: "outgoing", canonical: "message.sent" },
  { name: "message.sent", action: "outgoing", canonical: "message.sent" },
  // Message status and history: never a reason to answer anyone.
  { name: "MESSAGES_SET", action: "ignored", reason: "history_sync" },
  { name: "MESSAGES_UPDATE", action: "ignored", reason: "message_status" },
  { name: "MESSAGES_EDITED", action: "ignored", reason: "message_edited" },
  { name: "MESSAGES_DELETE", action: "ignored", reason: "message_deleted" },
  { name: "SEND_MESSAGE_UPDATE", action: "ignored", reason: "message_status" },
  { name: "message.updated", action: "ignored", reason: "message_status" },
  { name: "message.delivered", action: "ignored", reason: "message_status" },
  { name: "message.read", action: "ignored", reason: "message_status" },
  { name: "message.failed", action: "ignored", reason: "message_status" },
  // Session lifecycle: the bot's own connection, not a customer.
  { name: "CONNECTION_UPDATE", action: "ignored", reason: "session_lifecycle" },
  { name: "STATUS_INSTANCE", action: "ignored", reason: "session_lifecycle" },
  { name: "INSTANCE_CREATE", action: "ignored", reason: "session_lifecycle" },
  { name: "INSTANCE_DELETE", action: "ignored", reason: "session_lifecycle" },
  { name: "LOGOUT_INSTANCE", action: "ignored", reason: "session_lifecycle" },
  { name: "REMOVE_INSTANCE", action: "ignored", reason: "session_lifecycle" },
  { name: "session.connected", action: "ignored", reason: "session_lifecycle" },
  { name: "session.disconnected", action: "ignored", reason: "session_lifecycle" },
  { name: "session.reconnecting", action: "ignored", reason: "session_lifecycle" },
  { name: "session.reconnected", action: "ignored", reason: "session_lifecycle" },
  { name: "session.failed", action: "ignored", reason: "session_lifecycle" },
  { name: "session.connection_update", action: "ignored", reason: "session_lifecycle" },
  // QR codes: a session waiting to be scanned by the merchant.
  { name: "QRCODE_UPDATED", action: "ignored", reason: "session_qr" },
  { name: "session.qr_updated", action: "ignored", reason: "session_qr" },
  { name: "qr.generated", action: "ignored", reason: "session_qr" },
  // Groups, chats, contacts, presence and calls: nothing the bot answers.
  { name: "GROUPS_UPSERT", action: "ignored", reason: "group_update" },
  { name: "GROUP_UPDATE", action: "ignored", reason: "group_update" },
  { name: "GROUP_PARTICIPANTS_UPDATE", action: "ignored", reason: "group_update" },
  { name: "group.upsert", action: "ignored", reason: "group_update" },
  { name: "CHATS_SET", action: "ignored", reason: "chat_update" },
  { name: "CHATS_UPSERT", action: "ignored", reason: "chat_update" },
  { name: "CHATS_UPDATE", action: "ignored", reason: "chat_update" },
  { name: "CHATS_DELETE", action: "ignored", reason: "chat_update" },
  { name: "chat.updated", action: "ignored", reason: "chat_update" },
  { name: "CONTACTS_SET", action: "ignored", reason: "contact_update" },
  { name: "CONTACTS_UPSERT", action: "ignored", reason: "contact_update" },
  { name: "CONTACTS_UPDATE", action: "ignored", reason: "contact_update" },
  { name: "contact.updated", action: "ignored", reason: "contact_update" },
  { name: "PRESENCE_UPDATE", action: "ignored", reason: "presence" },
  { name: "presence.update", action: "ignored", reason: "presence" },
  { name: "CALL", action: "ignored", reason: "call" },
  { name: "call.update", action: "ignored", reason: "call" },
  // Names the provider's own documentation lists that its dashboard picker
  // does not show. They are not subscribed to, but a delivery that uses one is
  // acknowledged by name instead of being reported as unknown.
  { name: "session.open", action: "ignored", reason: "session_lifecycle" },
  { name: "session.close", action: "ignored", reason: "session_lifecycle" },
  { name: "session.qr", action: "ignored", reason: "session_qr" },
  { name: "group.created", action: "ignored", reason: "group_update" },
  { name: "call.received", action: "ignored", reason: "call" },
  // Platform events.
  { name: "APPLICATION_STARTUP", action: "ignored", reason: "application_startup" },
  { name: "test", action: "ignored", reason: "test_event" },
  { name: "health.check", action: "ignored", reason: "health_check" },
];

/**
 * Events the account webhook asks the provider for.
 *
 * Every name here is one the provider actually has. It drops names it does not
 * know, and `POST /webhooks/set` replaces the whole subscription, so one
 * invented name unsubscribes everything else that was asked for: that is how
 * the bot went silent while the webhook still reported 100% success.
 *
 * Exactly one inbound event is listed. MESSAGES_UPSERT and message.received
 * both describe the same customer message, and subscribing to both would answer
 * that customer twice.
 */
export const WEBHOOK_SUBSCRIPTIONS: readonly string[] = [
  "message.received",
  "message.sent",
  "session.connected",
  "session.disconnected",
];

/**
 * Folds one spelling of an event name to the single form the catalogue uses:
 * lowercase, separators to dots, and the plural "messages." to the singular.
 * Providers spell the same event several ways ("MESSAGES_UPSERT",
 * "messages-upsert", "message:upsert"), and a spelling that misses the lookup
 * is a message the bot never sees.
 */
export function foldEventName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().toLowerCase().replace(/[\s:_-]+/g, ".");
  return trimmed.startsWith("messages.") ? `message.${trimmed.slice("messages.".length)}` : trimmed;
}

const BY_FOLDED_NAME = new Map<string, CataloguedEvent>();
for (const event of OMDAA_EVENTS) {
  const folded = foldEventName(event.name);
  if (!folded) continue;
  const existing = BY_FOLDED_NAME.get(folded);
  // Two spellings may fold to the same name (PRESENCE_UPDATE / presence.update)
  // as long as they mean the same thing; a collision that meant different
  // things would make the decision depend on list order, so it is refused here
  // and asserted in the test.
  if (existing && (existing.action !== event.action || existing.reason !== event.reason)) {
    throw new Error(`Omdaa event catalogue: "${event.name}" collides with "${existing.name}"`);
  }
  if (!existing) BY_FOLDED_NAME.set(folded, event);
}

export type ClassifiedEvent =
  | {
      known: true;
      /** The provider's spelling of the event that matched. */
      name: string;
      action: EventAction;
      /** Canonical name for a message event; the folded name otherwise. */
      canonical: string;
      /** Why an ignored event is dropped. */
      reason: string;
    }
  | {
      known: false;
      /** The name as it arrived, untouched, so the log can name it. */
      name: string;
      folded: string;
    };

/** Reads the event name out of a delivery body, top level or under `data`. */
export function eventNameOf(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const outer = payload as Record<string, unknown>;
  const inner =
    outer["data"] && typeof outer["data"] === "object" ? (outer["data"] as Record<string, unknown>) : {};
  const name = outer["event"] ?? inner["event"];
  return typeof name === "string" ? name : "";
}

/**
 * Decides what a delivery is, from its event name alone. An unknown name comes
 * back `known: false` with the name preserved: the receiver logs it by name and
 * body shape rather than answering 200 and forgetting it.
 */
export function classifyEvent(rawName: unknown): ClassifiedEvent {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  const folded = foldEventName(name);
  const event = folded ? BY_FOLDED_NAME.get(folded) : undefined;
  if (!event) return { known: false, name, folded };
  return {
    known: true,
    name: event.name,
    action: event.action,
    canonical: event.canonical ?? folded,
    reason: event.reason ?? event.action,
  };
}

/** True when the delivery is a message the bot may act on, in either direction. */
export function isMessageEvent(event: ClassifiedEvent): event is Extract<ClassifiedEvent, { known: true }> {
  return event.known && (event.action === "incoming" || event.action === "outgoing");
}
