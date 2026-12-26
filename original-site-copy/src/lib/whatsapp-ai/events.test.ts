import { describe, expect, it } from "vitest";
import {
  OMDAA_EVENTS,
  WEBHOOK_SUBSCRIPTIONS,
  classifyEvent,
  eventNameOf,
  foldEventName,
  isMessageEvent,
} from "./events";

describe("the provider's event catalogue", () => {
  it("gives every event the provider offers a decision", () => {
    // A name with no decision is a delivery the receiver can only answer 200
    // and forget, which is exactly how the bot went silent. Adding an event to
    // the catalogue without deciding what it means fails here.
    for (const event of OMDAA_EVENTS) {
      const classified = classifyEvent(event.name);
      expect(classified.known, event.name).toBe(true);
      if (!classified.known) continue;
      expect(["incoming", "outgoing", "ignored"], event.name).toContain(classified.action);
      if (classified.action === "ignored") {
        expect(classified.reason, event.name).toBeTruthy();
      } else {
        expect(classified.canonical, event.name).toBeTruthy();
      }
    }
  });

  it("never folds two spellings onto different decisions", () => {
    const seen = new Map<string, string>();
    for (const event of OMDAA_EVENTS) {
      const folded = foldEventName(event.name);
      expect(folded, event.name).not.toBe("");
      const decision = `${event.action}:${event.reason ?? event.canonical ?? ""}`;
      const previous = seen.get(folded);
      if (previous) expect(previous, event.name).toBe(decision);
      seen.set(folded, decision);
    }
  });

  it("answers message events and drops everything else on purpose", () => {
    const answered = OMDAA_EVENTS.filter((event) => event.action !== "ignored").map((event) => event.name);
    expect(answered.sort()).toEqual(
      ["MESSAGES_UPSERT", "SEND_MESSAGE", "message.incoming", "message.received", "message.sent"].sort(),
    );
  });
});

describe("classifyEvent", () => {
  it("reads a customer message however the provider spells it", () => {
    for (const spelling of [
      "MESSAGES_UPSERT",
      "messages.upsert",
      "messages-upsert",
      "message:upsert",
      " MESSAGES-UPSERT ",
      "message.received",
      "MESSAGE_RECEIVED",
      "message:received",
      "message.incoming",
    ]) {
      const classified = classifyEvent(spelling);
      expect(classified.known, spelling).toBe(true);
      if (!classified.known) continue;
      expect(classified.action, spelling).toBe("incoming");
      expect(isMessageEvent(classified), spelling).toBe(true);
    }
  });

  it("reads a sent message however the provider spells it", () => {
    for (const spelling of ["SEND_MESSAGE", "send_message", "send.message", "message.sent", "message:sent"]) {
      const classified = classifyEvent(spelling);
      expect(classified.known, spelling).toBe(true);
      if (!classified.known) continue;
      expect(classified.action, spelling).toBe("outgoing");
    }
  });

  it("keeps status, history and session events out of the answer path", () => {
    for (const spelling of ["MESSAGES_UPDATE", "MESSAGES_SET", "message.read", "message.delivered", "session.disconnected", "health.check"]) {
      const classified = classifyEvent(spelling);
      expect(classified.known, spelling).toBe(true);
      if (!classified.known) continue;
      expect(classified.action, spelling).toBe("ignored");
      expect(isMessageEvent(classified), spelling).toBe(false);
    }
  });

  it("names an unknown event instead of dropping it", () => {
    const classified = classifyEvent("MESSAGES_SOMETHING_NEW");
    expect(classified.known).toBe(false);
    expect(classified.name).toBe("MESSAGES_SOMETHING_NEW");
    expect(classified.folded).toBe("message.something.new");
    expect(isMessageEvent(classified)).toBe(false);
  });

  it("reads the event name from the top level or from data", () => {
    expect(eventNameOf({ event: "message.received" })).toBe("message.received");
    expect(eventNameOf({ data: { event: "MESSAGES_UPSERT" } })).toBe("MESSAGES_UPSERT");
    expect(eventNameOf({ data: {} })).toBe("");
    expect(eventNameOf(null)).toBe("");
  });
});

describe("the account webhook subscription", () => {
  it("asks only for events the provider actually has", () => {
    // The provider drops names it does not know, and POST /webhooks/set
    // replaces the whole subscription: one invented name ("message.incoming")
    // unsubscribed everything inbound while the webhook still reported 100%
    // success. Every name asked for must be a catalogued one, spelled the way
    // the provider spells it.
    for (const name of WEBHOOK_SUBSCRIPTIONS) {
      const classified = classifyEvent(name);
      expect(classified.known, name).toBe(true);
      if (!classified.known) continue;
      expect(classified.name, name).toBe(name);
    }
  });

  it("subscribes to exactly one inbound event", () => {
    const inbound = WEBHOOK_SUBSCRIPTIONS.filter((name) => {
      const classified = classifyEvent(name);
      return classified.known && classified.action === "incoming";
    });
    // Two inbound subscriptions would deliver the same customer message twice
    // and answer it twice.
    expect(inbound).toHaveLength(1);
  });

  it("subscribes to the outbound echo and the session lifecycle", () => {
    const actions = WEBHOOK_SUBSCRIPTIONS.map((name) => {
      const classified = classifyEvent(name);
      return classified.known ? classified.action : "unknown";
    });
    expect(actions).toContain("outgoing");
    expect(WEBHOOK_SUBSCRIPTIONS).toContain("session.connected");
    expect(WEBHOOK_SUBSCRIPTIONS).toContain("session.disconnected");
  });
});
