import { describe, expect, it } from "vitest";
import { CONVERSATION_POLL_MS, CONVERSATION_WAIT_MS, waitForEarlierReply } from "./reply.server";

/** A conversation with a controllable number of outstanding messages. */
function fakeDb(outstanding: () => number) {
  return {
    from() {
      const query = {
        select: () => query,
        in: () => query,
        eq: () => query,
        neq: () => query,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ count: outstanding(), data: null, error: null }).then(resolve),
      };
      return query;
    },
  };
}

describe("one message per conversation", () => {
  it("answers straight away when nothing earlier is outstanding", async () => {
    const db = fakeDb(() => 0);
    expect(await waitForEarlierReply(db, ["t"], "customer", "current")).toBe(true);
  });

  it("waits for the earlier reply and then answers with it in hand", async () => {
    let remaining = 1;
    const db = fakeDb(() => remaining);
    const slept: number[] = [];
    const settled = await waitForEarlierReply(db, ["t"], "customer", "current", {
      sleep: async (ms) => {
        slept.push(ms);
        remaining = 0;
      },
    });
    expect(settled).toBe(true);
    expect(slept).toEqual([CONVERSATION_POLL_MS]);
  });

  it("gives up at the bound and says so instead of leaving the customer waiting", async () => {
    const db = fakeDb(() => 1);
    let clock = 0;
    const settled = await waitForEarlierReply(db, ["t"], "customer", "current", {
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    expect(settled).toBe(false);
    expect(clock).toBeGreaterThanOrEqual(CONVERSATION_WAIT_MS);
  });

  it("keeps the wait small enough not to be felt", () => {
    expect(CONVERSATION_WAIT_MS).toBeLessThanOrEqual(3_000);
  });

  it("answers rather than stalling when the count cannot be read", async () => {
    const db = {
      from() {
        const query = {
          select: () => query,
          in: () => query,
          eq: () => query,
          neq: () => query,
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: { message: "boom" } }).then(resolve),
        };
        return query;
      },
    };
    expect(await waitForEarlierReply(db, ["t"], "customer", "current")).toBe(true);
  });
});
