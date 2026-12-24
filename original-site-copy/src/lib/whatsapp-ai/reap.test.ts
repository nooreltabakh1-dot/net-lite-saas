import { describe, expect, it } from "vitest";
import { ABANDONED_AFTER_MS, reapAbandonedRows } from "./reply.server";

type Row = Record<string, unknown>;

/** Records the update the reaper sends and returns the rows it matched. */
function fakeDb(rows: Row[]) {
  const seen: { statuses: unknown; cutoff: unknown; updated: string[] } = { statuses: null, cutoff: null, updated: [] };
  const client = {
    from() {
      const filters: Array<[string, unknown]> = [];
      let statuses: unknown = null;
      const query = {
        select: () => query,
        in: (column: string, value: unknown) => {
          if (column === "status") statuses = value;
          filters.push([column, value]);
          return query;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        lt: (column: string, value: unknown) => {
          seen.cutoff = value;
          filters.push([column, value]);
          return query;
        },
        neq: () => query,
        limit: () => query,
        update: (values: Record<string, unknown>) => {
          seen.statuses = values["status"];
          return {
            in: (_column: string, ids: string[]) => {
              seen.updated = ids;
              return Promise.resolve({ error: null });
            },
          };
        },
        then: (resolve: (value: unknown) => unknown) => {
          const matched = rows.filter((row) => {
            if (!Array.isArray(statuses) || !statuses.includes(row["status"])) return false;
            return String(row["created_at"] ?? "") < String(seen.cutoff ?? "");
          });
          return Promise.resolve({ data: matched.map((row) => ({ id: row["id"] })), error: null }).then(resolve);
        },
      };
      return query;
    },
  };
  return { client, seen };
}

const now = new Date(Date.UTC(2026, 11, 24, 12, 0, 0));
const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();

describe("reaping messages that were never answered", () => {
  it("marks a row that has been waiting more than two minutes", async () => {
    const db = fakeDb([
      { id: "stale", status: "received", created_at: at(5) },
      { id: "fresh", status: "received", created_at: at(0.5) },
    ]);
    const count = await reapAbandonedRows(db.client, ["t"], "customer", "current", now);
    expect(count).toBe(1);
    expect(db.seen.updated).toEqual(["stale"]);
    expect(db.seen.statuses).toBe("abandoned");
  });

  it("leaves a message that is still being answered alone", async () => {
    const db = fakeDb([{ id: "fresh", status: "processing", created_at: at(0.2) }]);
    expect(await reapAbandonedRows(db.client, ["t"], "customer", "current", now)).toBe(0);
  });

  it("has nothing to do when every row was answered", async () => {
    const db = fakeDb([{ id: "done", status: "replied", created_at: at(9) }]);
    expect(await reapAbandonedRows(db.client, ["t"], "customer", "current", now)).toBe(0);
  });

  it("uses a two minute window", () => {
    expect(ABANDONED_AFTER_MS).toBe(120_000);
  });
});
