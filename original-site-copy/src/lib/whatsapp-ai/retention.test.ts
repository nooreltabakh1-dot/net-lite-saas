import { describe, expect, it } from "vitest";
import {
  KEEP_PER_CONVERSATION,
  pruneWhatsappMessages,
  readRetentionHours,
  retentionCutoff,
} from "./retention.server";

type Row = Record<string, unknown>;

/**
 * A small stand-in for the Supabase client. The trim itself lives in the
 * database, so the fake implements the function's contract - keep the newest N
 * of each conversation, then drop anything past the window - and the test
 * checks the job calls it with the right numbers and reports what came back.
 */
function fakeDb(seed: { retention?: number; messages: Row[]; handovers?: Row[]; missingFunction?: boolean }) {
  const state = {
    limits: { message_retention_hours: seed.retention ?? 24 },
    messages: [...seed.messages],
    handovers: [...(seed.handovers ?? [])],
  };

  class Query {
    table: string;
    op: "select" | "delete" = "select";
    filters: Array<[string, unknown]> = [];
    excluded: Array<[string, unknown]> = [];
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
    neq(column: string, value: unknown) {
      this.excluded.push([column, value]);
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
    private rows(): Row[] {
      const key = this.table === "whatsapp_incoming_messages" ? "messages" : "handovers";
      const list = state[key] as Row[];
      const kept = list.filter(
        (row) =>
          this.filters.every(([column, value]) => String(row[column] ?? "") < String(value)) &&
          this.excluded.every(([column, value]) => String(row[column] ?? "") !== String(value)),
      );
      if (!this.orderBy) return kept;
      const [column, ascending] = this.orderBy;
      const sorted = [...kept].sort((a, b) => String(a[column] ?? "").localeCompare(String(b[column] ?? "")));
      return ascending ? sorted : sorted.reverse();
    }
    private run() {
      if (this.op === "delete") {
        const doomed = this.rows();
        const key = this.table === "whatsapp_incoming_messages" ? "messages" : "handovers";
        const ids = new Set(doomed.map((row) => row.id));
        state[key] = (state[key] as Row[]).filter((row) => !ids.has(row.id));
        return { data: doomed.map((row) => ({ id: row.id })), error: null, count: null };
      }
      if (this.limitN !== null) {
        return { data: this.rows().slice(0, this.limitN), error: null, count: null };
      }
      return { data: null, error: null, count: (state.messages as Row[]).length };
    }
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve(this.run()).then(resolve, reject);
    }
  }

  const rpc = (name: string, args: Record<string, unknown>) => {
    if (name !== "prune_whatsapp_messages") return Promise.resolve({ data: null, error: { message: "unknown function" } });
    if (seed.missingFunction) {
      return Promise.resolve({ data: null, error: { message: "Could not find the function public.prune_whatsapp_messages" } });
    }
    const cutoff = new Date(String(args["p_now"])).getTime() - Number(args["p_hours"]) * 3600_000;
    const keep = Number(args["p_keep"]);
    const groups = new Map<string, Row[]>();
    for (const row of state.messages as Row[]) {
      const key = `${String(row["tenant_id"] ?? "")}\u0000${String(row["from_number"] ?? "")}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const doomed = new Set<string>();
    for (const rows of groups.values()) {
      const ordered = [...rows].sort((a, b) => {
        const byTime = String(b["created_at"] ?? "").localeCompare(String(a["created_at"] ?? ""));
        return byTime !== 0 ? byTime : String(b["id"] ?? "").localeCompare(String(a["id"] ?? ""));
      });
      ordered.forEach((row, index) => {
        if (index >= keep || new Date(String(row["created_at"])).getTime() < cutoff) doomed.add(String(row["id"]));
      });
    }
    state.messages = (state.messages as Row[]).filter((row) => !doomed.has(String(row["id"])));
    const expired = (state.handovers as Row[]).filter((row) => new Date(String(row["paused_until"])).getTime() < cutoff);
    state.handovers = (state.handovers as Row[]).filter((row) => !expired.includes(row));
    return Promise.resolve({
      data: [{ removed: doomed.size, remaining: (state.messages as Row[]).length, handovers_removed: expired.length }],
      error: null,
    });
  };

  return { client: { from: (table: string) => new Query(table), rpc }, state };
}

const hoursAgo = (hours: number) => new Date(Date.UTC(2026, 11, 24, 12, 0, 0) - hours * 3600_000).toISOString();
const now = new Date(Date.UTC(2026, 11, 24, 12, 0, 0));
const message = (id: string, hours: number, conversation = "a") => ({
  id,
  tenant_id: conversation,
  from_number: "customer-1",
  created_at: hoursAgo(hours),
});

describe("readRetentionHours", () => {
  it("uses the stored window", () => {
    expect(readRetentionHours({ message_retention_hours: 48 })).toBe(48);
  });

  it("falls back to a day when the row is missing or nonsense", () => {
    expect(readRetentionHours(null)).toBe(24);
    expect(readRetentionHours({ message_retention_hours: 0 })).toBe(24);
    expect(readRetentionHours({ message_retention_hours: "x" })).toBe(24);
  });
});

describe("retentionCutoff", () => {
  it("moves back by the window", () => {
    expect(retentionCutoff(now, 24).toISOString()).toBe("2026-12-23T12:00:00.000Z");
  });
});

describe("pruneWhatsappMessages", () => {
  it("keeps the newest three messages of a conversation and removes the rest", async () => {
    const db = fakeDb({
      messages: [message("m1", 5), message("m2", 4), message("m3", 3), message("m4", 2), message("m5", 1)],
    });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(KEEP_PER_CONVERSATION).toBe(3);
    expect(result).toMatchObject({ hours: 24, keep: 3, removed: 2, remaining: 3 });
    expect(db.state.messages.map((row) => row.id).sort()).toEqual(["m3", "m4", "m5"]);
  });

  it("counts each conversation on its own", async () => {
    const db = fakeDb({
      messages: [
        message("a1", 5, "a"), message("a2", 4, "a"), message("a3", 3, "a"),
        message("b1", 5, "b"), message("b2", 4, "b"), message("b3", 3, "b"),
      ],
    });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result.removed).toBe(0);
    expect(db.state.messages.length).toBe(6);
  });

  it("removes a message past the window even when it is one of the newest", async () => {
    const db = fakeDb({ messages: [message("old", 48), message("older", 30)] });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result.removed).toBe(2);
    expect(db.state.messages.length).toBe(0);
  });

  it("follows a shorter window set in the settings row", async () => {
    const db = fakeDb({ retention: 2, messages: [message("fresh", 1), message("recent", 4)] });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result).toMatchObject({ hours: 2, removed: 1, remaining: 1 });
    expect(db.state.messages.map((row) => row.id)).toEqual(["fresh"]);
  });

  it("drops expired handover pauses and keeps the live ones", async () => {
    const db = fakeDb({
      messages: [message("fresh", 1)],
      handovers: [
        { id: "live", paused_until: new Date(now.getTime() + 10 * 60_000).toISOString() },
        { id: "expired", paused_until: hoursAgo(30) },
      ],
    });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result.handoversRemoved).toBe(1);
    expect(db.state.handovers.map((row) => row.id)).toEqual(["live"]);
  });

  it("still clears old messages when the trim function is not installed yet", async () => {
    const db = fakeDb({ missingFunction: true, messages: [message("fresh", 1), message("old", 30)] });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result).toMatchObject({ keep: 0, removed: 1, remaining: 1 });
    expect(db.state.messages.map((row) => row.id)).toEqual(["fresh"]);
  });
});
