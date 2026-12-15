import { supabaseAdmin } from "@/integrations/supabase/client.server";

const ORPHAN_STORAGE_BUCKETS = [
  "invoice-images",
  "platform-subscription-proofs",
] as const;

type OrphanStorageBucket = (typeof ORPHAN_STORAGE_BUCKETS)[number];
type OrphanPathRow = { object_path: string };

/**
 * Remove at most one batch per bucket. The database applies the 24-hour age
 * threshold and checks every known reference; it is called a second time with
 * the candidate paths immediately before Storage API deletion.
 */
export async function cleanupOrphanedStorage() {
  const results: Array<{
    bucket: OrphanStorageBucket;
    candidates: number;
    rechecked: number;
    deleted: number;
  }> = [];

  for (const bucket of ORPHAN_STORAGE_BUCKETS) {
    const { data, error } = await (supabaseAdmin as any).rpc("get_orphaned_storage_paths", {
      p_bucket_id: bucket,
      p_paths: null,
      p_limit: 100,
    });
    if (error) {
      throw new Error(`Orphan Storage scan failed for ${bucket}: ${error.message}`);
    }

    const rows = (data ?? []) as OrphanPathRow[];
    const candidates = [...new Set(
      rows
        .map((row) => row?.object_path)
        .filter((path): path is string => typeof path === "string" && path.length > 0),
    )];

    if (candidates.length === 0) {
      results.push({ bucket, candidates: 0, rechecked: 0, deleted: 0 });
      continue;
    }

    const { data: safeData, error: recheckError } = await (supabaseAdmin as any).rpc(
      "get_orphaned_storage_paths",
      {
        p_bucket_id: bucket,
        p_paths: candidates,
        p_limit: 100,
      },
    );
    if (recheckError) {
      throw new Error(`Orphan Storage recheck failed for ${bucket}: ${recheckError.message}`);
    }

    const safeRows = (safeData ?? []) as OrphanPathRow[];
    const safePaths = [...new Set(
      safeRows
        .map((row) => row?.object_path)
        .filter((path): path is string => typeof path === "string" && candidates.includes(path)),
    )];

    let deleted = 0;
    if (safePaths.length > 0) {
      const { data: removed, error: removeError } = await supabaseAdmin.storage
        .from(bucket)
        .remove(safePaths);
      if (removeError) {
        throw new Error(`Orphan Storage deletion failed for ${bucket}: ${removeError.message}`);
      }
      deleted = removed?.length ?? 0;
    }

    results.push({
      bucket,
      candidates: candidates.length,
      rechecked: safePaths.length,
      deleted,
    });
  }

  return results;
}
