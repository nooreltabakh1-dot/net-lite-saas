import { describe, expect, it, vi } from "vitest";
import { deleteExpiredRowsInBatches } from "./expired-row-cleanup";

describe("bounded expired-row cleanup", () => {
  it("deletes candidates in batches and reuses one expiry cutoff", async () => {
    const loadBatch = vi.fn()
      .mockResolvedValueOnce([{ id: "a" }, { id: "b" }])
      .mockResolvedValueOnce([{ id: "c" }]);
    const deleteBatch = vi.fn()
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);

    const result = await deleteExpiredRowsInBatches({
      cutoff: "2026-12-12T00:00:00.000Z",
      batchSize: 2,
      maxBatches: 5,
      loadBatch,
      deleteBatch,
    });

    expect(result).toEqual({ deleted: 3, batches: 2, hasMore: false });
    expect(loadBatch).toHaveBeenNthCalledWith(1, "2026-12-12T00:00:00.000Z", 2);
    expect(loadBatch).toHaveBeenNthCalledWith(2, "2026-12-12T00:00:00.000Z", 2);
    expect(deleteBatch).toHaveBeenNthCalledWith(1, ["a", "b"], "2026-12-12T00:00:00.000Z");
    expect(deleteBatch).toHaveBeenNthCalledWith(2, ["c"], "2026-12-12T00:00:00.000Z");
  });

  it("stops at the configured batch cap and reports that more rows may remain", async () => {
    const loadBatch = vi.fn().mockResolvedValue([{ id: "a" }, { id: "b" }]);
    const deleteBatch = vi.fn().mockResolvedValue(2);

    const result = await deleteExpiredRowsInBatches({
      cutoff: "2026-12-12T00:00:00.000Z",
      batchSize: 2,
      maxBatches: 3,
      loadBatch,
      deleteBatch,
    });

    expect(result).toEqual({ deleted: 6, batches: 3, hasMore: true });
    expect(loadBatch).toHaveBeenCalledTimes(3);
  });

  it("does not attempt a delete when there are no expired candidates", async () => {
    const deleteBatch = vi.fn();

    const result = await deleteExpiredRowsInBatches({
      cutoff: "2026-12-12T00:00:00.000Z",
      loadBatch: async () => [],
      deleteBatch,
    });

    expect(result).toEqual({ deleted: 0, batches: 0, hasMore: false });
    expect(deleteBatch).not.toHaveBeenCalled();
  });

  it("propagates query failures instead of reporting a false cleanup success", async () => {
    await expect(deleteExpiredRowsInBatches({
      cutoff: "2026-12-12T00:00:00.000Z",
      loadBatch: async () => { throw new Error("database unavailable"); },
      deleteBatch: async () => 0,
    })).rejects.toThrow("database unavailable");
  });
});
