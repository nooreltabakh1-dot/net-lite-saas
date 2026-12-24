import { describe, expect, it } from "vitest";
import {
  DEFAULT_IDLE_MINUTES,
  idleCutoff,
  pruneWhatsappConversations,
  readIdleMinutes,
} from "./retention.server";

type Row = Record<string, unknown>;

/**
 * A stand-in for the Supabase client. The purge lives in the database, so the
 * fake implements its contract - a conversation is finished when its newest
 * message is older than the window, and then all of it goes - and the test
 * checks the job asks for the right window and reports what came back.
 */
function fakeDb(seed: { idle?: number; messages: Row[]; handovers?: Row[]; missingFunction?: boolean }) {
  const state = {
    limits: { conversation_idle_minutes: seed.idle ?? 15 },
    messages: [...seed.messages],
    handovers: [...(seed.handovers ?? [])],
  };

  class Query {
    table: string;
    op: "select" | "delete" = "select";
    filters: Array<[string, unknown]> = [];
    orderBy: [string, boolean] | null = null;
    limitN: number | null = null;
    constructor(table: string) {
      this.table = table;
    }
    select() {
      return this;
    }
    eq() {
      return this;
    }
    lt(column: string, value: unknown) {
      this.filters.push([column, value]);
      return this;
    }
    order(column: string, options?: { ascending?: boolean }) {
      this.orderBy = [column, options?.ascending !== false];
      return this;
    }
    limit(count: number) {
      this.limitN = count;
      return this;
    }
    delete() {
      this.op = "delete";
      return this;
    }
    maybeSingle() {
      return Promise.resolve({ data: this.table === "whatsapp_ai_limits" ? state.limits : null, error: null });
    }
    private run() {
      const key = this.table === "whatsapp_incoming_messages" ? "messages" : "handovers";
      const list = state[key] as Row[];
      const kept = list.filter((row) => this.filters.every(([column, value]) => String(row[column] ?? "") < String(value)));
      if (this.op === "delete") {
        const ids = new Set(kept.map((row) => row.id));
        state[key] = list.filter((row) => !ids.has(row.id));
        return { data: kept.map((row) => ({ id: row.id })), error: null, count: null };
      }
      if (this.limitN !== null) return { data: kept.slice(0, this.limitN), error: null, count: null };
      return { data: null, error: null, count: (state.messages as Row[]).length };
    }
    then(resolve: (value: unknown) => unknown) {
      return Promise.resolve(this.run()).then(resolve);
    }
  }

  const rpc = (name: string, args: Record<string, unknown>) => {
    if (name !== "prune_whatsapp_conversations") return Promise.resolve({ data: null, error: { message: "unknown function" } });
    if (seed.missingFunction) {
      return Promise.resolve({ data: null, error: { message: "Could not find the function public.prune_whatsapp_conversations" } });
    }
    const nowMs = new Date(String(args["p_now"])).getTime();
    const cutoff = nowMs - Number(args["p_idle_minutes"]) * 60_000;
    const newest = new Map<string, number>();
    for (const row of state.messages as Row[]) {
      const key = `${String(row["tenant_id"] ?? "")}\u0000${String(row["from_number"] ?? "")}`;
      const at = new Date(String(row["created_at"])).getTime();
      newest.set(key, Math.max(newest.get(key) ?? 0, at));
    }
    const quiet = new Set([...newest.entries()].filter(([, at]) => at < cutoff).map(([key]) => key));
    const doomed = (state.messages as Row[]).filter((row) =>
      quiet.has(`${String(row["tenant_id"] ?? "")}\u0000${String(row["from_number"] ?? "")}`),
    );
    state.messages = (state.messages as Row[]).filter((row) => !doomed.includes(row));
    const expired = (state.handovers as Row[]).filter((row) => new Date(String(row["paused_until"])).getTime() < nowMs);
    state.handovers = (state.handovers as Row[]).filter((row) => !expired.includes(row));
    return Promise.resolve({
      data: [{ conversations: quiet.size, removed: doomed.length, remaining: (state.messages as Row[]).length, handovers_removed: expired.length }],
      error: null,
    });
  };

  return { client: { from: (table: string) => new Query(table), rpc }, state };
}

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 24, 12, 0, 0) - minutesAgo * 60_000).toISOString();
const now = new Date(Date.UTC(2026, 11, 24, 12, 0, 0));
const message = (id: string, minutesAgo: number, conversation = "a") => ({
  id,
  tenant_id: conversation,
  from_number: "customer-1",
  created_at: at(minutesAgo),
});

describe("readIdleMinutes", () => {
  it("uses the stored window", () => {
    expect(readIdleMinutes({ conversation_idle_minutes: 45 })).toBe(45);
  });

  it("falls back to fifteen minutes when the row is missing or nonsense", () => {
    expect(DEFAULT_IDLE_MINUTES).toBe(15);
    expect(readIdleMinutes(null)).toBe(15);
    expect(readIdleMinutes({ conversation_idle_minutes: 0 })).toBe(15);
    expect(readIdleMinutes({ conversation_idle_minutes: "x" })).toBe(15);
  });
});

describe("idleCutoff", () => {
  it("moves back by the window", () => {
    expect(idleCutoff(now, 30).toISOString()).toBe("2026-12-24T11:30:00.000Z");
  });
});

describe("pruneWhatsappConversations", () => {
  it("keeps a whole conversation while the customer is still talking", async () => {
    // The oldest message is well past the window; the newest is one minute old,
    // so the conversation is alive and nothing in it may go.
    const db = fakeDb({ messages: [message("m1", 240), message("m2", 90), message("m3", 1)] });
    const result = await pruneWhatsappConversations(db.client, now);
    expect(result).toMatchObject({ idleMinutes: 15, conversations: 0, removed: 0, remaining: 3 });
    expect(db.state.messages.length).toBe(3);
  });

  it("deletes the whole conversation once the customer has been quiet for the window", async () => {
    const db = fakeDb({ messages: [message("m1", 200), message("m2", 120), message("m3", 45)] });
    const result = await pruneWhatsappConversations(db.client, now);
    expect(result).toMatchObject({ conversations: 1, removed: 3, remaining: 0 });
    expect(db.state.messages.length).toBe(0);
  });

  it("removes only the conversations that went quiet", async () => {
    const db = fakeDb({
      messages: [message("a1", 120, "a"), message("a2", 60, "a"), message("b1", 5, "b"), message("b2", 1, "b")],
    });
    const result = await pruneWhatsappConversations(db.client, now);
    expect(result).toMatchObject({ conversations: 1, removed: 2, remaining: 2 });
    expect(db.state.messages.map((row) => row.id)).toEqual(["b1", "b2"]);
  });

  it("follows a shorter window set in the settings row", async () => {
    const db = fakeDb({ idle: 5, messages: [message("old", 20), message("new", 8)] });
    const result = await pruneWhatsappConversations(db.client, now);
    expect(result).toMatchObject({ idleMinutes: 5, conversations: 1, removed: 2 });
    expect(db.state.messages.length).toBe(0);
  });

  it("drops handover pauses that have already expired", async () => {
    const db = fakeDb({
      messages: [message("fresh", 1)],
      handovers: [
        { id: "live", paused_until: new Date(now.getTime() + 10 * 60_000).toISOString() },
        { id: "expired", paused_until: at(60) },
      ],
    });
    const result = await pruneWhatsappConversations(db.client, now);
    expect(result.handoversRemoved).toBe(1);
    expect(db.state.handovers.map((row) => row.id)).toEqual(["live"]);
  });

  it("still clears old messages when the purge function is not installed yet", async () => {
    const db = fakeDb({ missingFunction: true, messages: [message("fresh", 1), message("old", 60)] });
    const result = await pruneWhatsappConversations(db.client, now);
    expect(result).toMatchObject({ conversations: 0, removed: 1, remaining: 1 });
    expect(db.state.messages.map((row) => row.id)).toEqual(["fresh"]);
  });
});
