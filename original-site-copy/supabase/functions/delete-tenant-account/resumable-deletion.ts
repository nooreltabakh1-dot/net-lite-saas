export type DeletionStorageBucket = "invoice-images" | "platform-subscription-proofs";
export type DeletionStorageItem = {
  id: string;
  bucket_id: DeletionStorageBucket;
  object_path: string;
};

export const DELETION_STORAGE_BATCH_SIZE = 100;
export const DELETION_STORAGE_MAX_BATCHES_PER_REQUEST = 10;

/** Keep each provider request scoped to one bucket and remove duplicate paths. */
export function groupDeletionStorageItems(items: DeletionStorageItem[]) {
  const groups: Record<DeletionStorageBucket, DeletionStorageItem[]> = {
    "invoice-images": [],
    "platform-subscription-proofs": [],
  };
  const seen = new Set<string>();
  for (const item of items) {
    const key = item.bucket_id + "\\0" + item.object_path;
    if (!item.id || !item.object_path.trim() || seen.has(key)) continue;
    seen.add(key);
    groups[item.bucket_id].push(item);
  }
  return groups;
}
