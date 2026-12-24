import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform-trial.server", () => ({
  getTenantPremiumAccess: async () => ({ allowed: true }),
}));

import { answerInboundMessage } from "./reply.server";
import { customerBurstReached, dailyLimitReached, DEFAULT_LIMITS, handoverActive, handoverExpiry } from "./limits";

/**
 * The guards that stand between the bot and a loop, driven through the real
 * reply path against a stand-in database. Each case is the one that would
 * actually bite: a provider redelivery, the bot's own message coming back, a
 * customer sending a burst, a conversation past the daily cap, a merchant
 * handover.
 */

type Script = {
  /** False when the row was already claimed by another delivery. */
  claim?: boolean;
  /** False when the session matches no connection. */
  connection?: boolean;
  handover?: Array<{ paused_until: string }>;
  limits?: Record<string, unknown> | null;
  dailyCount?: number;
  burstCount?: number;
};

type Filter = [string, string, unknown];

function fakeDb(script: Script) {
  const seen: Array<{ table: string; filters: Filter[] }> = [];

  function single(table: string) {
    if (table === "whatsapp_incoming_messages") {
      return { data: script.claim === false ? null : { id: "row-1" }, error: null };
    }
    if (table === "account_whatsapp_connections") {
      return { data: script.connection === false ? null : { id: "conn-1" }, error: null };
    }
    if (table === "whatsapp_ai_limits") {
      return {
        data:
          script.limits === undefined
            ? { daily_reply_limit: 2000, customer_burst_limit: 12, customer_burst_window_minutes: 10 }
            : script.limits,
        error: null,
      };
    }
    return { data: null, error: null };
  }

  function list(table: string, filters: Filter[]) {
    if (table === "whatsapp_ai_handovers") return { data: script.handover ?? [], error: null };
    if (table === "whatsapp_incoming_messages") {
      // The daily count filters by section; the burst count narrows to one
      // customer. That difference is how the two are told apart here.
      const perCustomer = filters.some(([op, column]) => op === "eq" && column === "from_number");
      return { data: null, error: null, count: perCustomer ? (script.burstCount ?? 0) : (script.dailyCount ?? 0) };
    }
    return { data: [], error: null };
  }

  const from = (table: string) => {
    const filters: Filter[] = [];
    seen.push({ table, filters });
    const query: any = {
      select: () => query,
      update: () => query,
      insert: () => query,
      eq: (column: string, value: unknown) => {
        filters.push(["eq", column, value]);
        return query;
      },
      in: (column: string, value: unknown) => {
        filters.push(["in", column, value]);
        return query;
      },
      neq: (column: string, value: unknown) => {
        filters.push(["neq", column, value]);
        return query;
      },
      gte: (column: string, value: unknown) => {
        filters.push(["gte", column, value]);
        return query;
      },
      order: () => query,
      limit: () => query,
      maybeSingle: () => Promise.resolve(single(table)),
      then: (resolve: any, reject: any) => Promise.resolve(list(table, filters)).then(resolve, reject),
    };
    return query;
  };

  return { db: { from } as any, seen };
}

const base = {
  tenantId: "section-1",
  tenantIds: ["section-1"],
  chatId: "201112223334@s.whatsapp.net",
  sessionId: "sess_1",
  customer: "201112223334",
  text: "السلام عليكم",
  providerMessageId: "msg-1",
};

describe("a delivery that must not be answered twice", () => {
  it("stops when another delivery already claimed the row", async () => {
    const { db } = fakeDb({ claim: false });
    const outcome = await answerInboundMessage({ ...base, db });
    expect(outcome).toEqual({ replied: false, reason: "already_claimed" });
  });

  it("stops when the session belongs to no connection", async () => {
    const { db } = fakeDb({ connection: false });
    const outcome = await answerInboundMessage({ ...base, db });
    expect(outcome).toEqual({ replied: false, reason: "session_unknown" });
  });
});

describe("a merchant handling the conversation", () => {
  it("stays quiet while the handover pause is running", async () => {
    const { db } = fakeDb({ handover: [{ paused_until: handoverExpiry().toISOString() }] });
    const outcome = await answerInboundMessage({ ...base, db });
    expect(outcome).toEqual({ replied: false, reason: "handover" });
  });

  it("answers again once the pause has expired", async () => {
    const expired = new Date(Date.now() - 60_000).toISOString();
    const { db } = fakeDb({ handover: [{ paused_until: expired }] });
    const outcome = await answerInboundMessage({ ...base, db });
    expect(outcome.reason).not.toBe("handover");
  });

  it("keeps the pause to one conversation", () => {
    const paused = handoverExpiry();
    expect(handoverActive(paused.toISOString())).toBe(true);
    expect(handoverActive(new Date(Date.now() - 1_000).toISOString())).toBe(false);
    expect(handoverActive(null)).toBe(false);
  });
});

describe("the breakers that stop a runaway", () => {
  it("stops a customer burst at the limit, which is what two bots answering each other reach", async () => {
    const { db } = fakeDb({ burstCount: DEFAULT_LIMITS.customerBurstLimit });
    const outcome = await answerInboundMessage({ ...base, db });
    expect(outcome).toEqual({ replied: false, reason: "customer_loop_breaker" });
  });

  it("stops the day at the daily limit", async () => {
    const { db } = fakeDb({ dailyCount: DEFAULT_LIMITS.dailyReplyLimit });
    const outcome = await answerInboundMessage({ ...base, db });
    expect(outcome).toEqual({ replied: false, reason: "daily_loop_breaker" });
  });

  it("counts a refused send towards both breakers, not only a delivered one", async () => {
    const { db, seen } = fakeDb({ burstCount: 1 });
    await answerInboundMessage({ ...base, db });
    const counts = seen.filter(
      (entry) => entry.table === "whatsapp_incoming_messages" && entry.filters.some(([op, column]) => op === "in" && column === "status"),
    );
    expect(counts).toHaveLength(2);
    for (const entry of counts) {
      const statuses = entry.filters.find(([op, column]) => op === "in" && column === "status")?.[2];
      expect(statuses).toEqual(["replied", "failed"]);
    }
  });

  it("trips one reply before the limit is reached, never after", () => {
    const limits = { ...DEFAULT_LIMITS, customerBurstLimit: 12, dailyReplyLimit: 2000 };
    expect(customerBurstReached(11, limits)).toBe(false);
    expect(customerBurstReached(12, limits)).toBe(true);
    expect(dailyLimitReached(1999, limits)).toBe(false);
    expect(dailyLimitReached(2000, limits)).toBe(true);
  });

  it("falls back to the default breakers when the row is missing or unreadable", () => {
    const { db } = fakeDb({ limits: null, dailyCount: DEFAULT_LIMITS.dailyReplyLimit });
    return answerInboundMessage({ ...base, db }).then((outcome) => {
      expect(outcome).toEqual({ replied: false, reason: "daily_loop_breaker" });
    });
  });
});
