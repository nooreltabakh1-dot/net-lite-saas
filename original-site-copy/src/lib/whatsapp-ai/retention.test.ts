import { describe, expect, it } from "vitest";
import { pruneWhatsappMessages, readRetentionHours, retentionCutoff } from "./retention.server";

type Row = Record<string, unknown>;

/**
 * A small stand-in for the Supabase client that keeps rows in memory, so the
 * cleanup can be run against a window we control and the before/after counts
 * are real counts of a real store.
 */
function fakeDb(seed: { retention?: number; messages: Row[]; handovers?: Row[] }) {
  const state = {
    limits: { message_retention_hours: seed.retention ?? 24 },
    messages: [...seed.messages],
    handovers: [...(seed.handovers ?? [])],
  };
  let counter = 0;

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
        (state[key] as Row[]) = (state[key] as Row[]).filter((row) => !ids.has(row.id));
        return { data: doomed.map((row) => ({ id: row.id })), error: null, count: null };
      }
      if (this.limitN !== null) {
        return { data: this.rows().slice(0, this.limitN), error: null, count: null };
      }
      return { data: null, error: null, count: (state.messages as Row[]).length };
    }
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      counter += 1;
      return Promise.resolve(this.run()).then(resolve, reject);
    }
  }

  return {
    client: { from: (table: string) => new Query(table) },
    state,
    queries: () => counter,
  };
}

const hoursAgo = (hours: number) => new Date(Date.UTC(2026, 11, 24, 12, 0, 0) - hours * 3600_000).toISOString();
const now = new Date(Date.UTC(2026, 11, 24, 12, 0, 0));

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
  it("keeps a day and removes everything older, counting both sides", async () => {
    const db = fakeDb({
      messages: [
        { id: "fresh", created_at: hoursAgo(1) },
        { id: "recent", created_at: hoursAgo(23) },
        { id: "old", created_at: hoursAgo(25) },
        { id: "older", created_at: hoursAgo(48) },
      ],
    });
    const before = db.state.messages.length;
    const result = await pruneWhatsappMessages(db.client, now);
    expect(before).toBe(4);
    expect(result).toMatchObject({ hours: 24, removed: 2, remaining: 2 });
    expect(db.state.messages.map((row) => row.id).sort()).toEqual(["fresh", "recent"]);
  });

  it("follows a shorter window set in the settings row", async () => {
    const db = fakeDb({
      retention: 2,
      messages: [
        { id: "fresh", created_at: hoursAgo(1) },
        { id: "recent", created_at: hoursAgo(23) },
        { id: "old", created_at: hoursAgo(25) },
      ],
    });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result).toMatchObject({ hours: 2, removed: 2, remaining: 1 });
    expect(db.state.messages.map((row) => row.id)).toEqual(["fresh"]);
  });

  it("drops expired handover pauses and keeps the live ones", async () => {
    const db = fakeDb({
      messages: [{ id: "fresh", created_at: hoursAgo(1) }],
      handovers: [
        { id: "live", paused_until: new Date(now.getTime() + 10 * 60_000).toISOString() },
        { id: "expired", paused_until: hoursAgo(30) },
      ],
    });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result.handoversRemoved).toBe(1);
    expect(db.state.handovers.map((row) => row.id)).toEqual(["live"]);
  });

  it("leaves the newest message alone so the settings card still has one", async () => {
    const db = fakeDb({ messages: [{ id: "only", created_at: hoursAgo(0.5) }] });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result.removed).toBe(0);
    expect(db.state.messages.map((row) => row.id)).toEqual(["only"]);
  });

  it("keeps the newest message even when the merchant has been quiet past the window", async () => {
    const db = fakeDb({
      messages: [
        { id: "old", created_at: hoursAgo(72) },
        { id: "newest", created_at: hoursAgo(48) },
      ],
    });
    const result = await pruneWhatsappMessages(db.client, now);
    expect(result.removed).toBe(1);
    expect(db.state.messages.map((row) => row.id)).toEqual(["newest"]);
  });
});
