export type ExpiredRow = { id: string };

type ExpiredRowCleanupOptions = {
  cutoff: string;
  batchSize?: number;
  maxBatches?: number;
  loadBatch: (cutoff: string, limit: number) => Promise<ExpiredRow[]>;
  deleteBatch: (ids: string[], cutoff: string) => Promise<number>;
};

/**
 * Deletes only rows still expired at deletion time, using bounded batches.
 * The caller owns the expiry predicate and should back it with an index.
 */
export async function deleteExpiredRowsInBatches({
  cutoff,
  batchSize = 500,
  maxBatches = 10,
  loadBatch,
  deleteBatch,
}: ExpiredRowCleanupOptions) {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error("batchSize must be a positive integer");
  }
  if (!Number.isInteger(maxBatches) || maxBatches < 1) {
    throw new Error("maxBatches must be a positive integer");
  }

  let deleted = 0;
  let batches = 0;
  let hasMore = false;

  while (batches < maxBatches) {
    const rows = await loadBatch(cutoff, batchSize);
    if (rows.length === 0) break;

    const ids = [...new Set(rows.map(row => row.id).filter(Boolean))];
    if (ids.length > 0) deleted += await deleteBatch(ids, cutoff);
    batches += 1;

    if (rows.length < batchSize) break;
    if (batches === maxBatches) hasMore = true;
  }

  return { deleted, batches, hasMore };
}
