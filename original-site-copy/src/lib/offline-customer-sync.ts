import { supabase } from "@/integrations/supabase/client";
import {
  readOfflineCustomerMutations,
  removeOfflineMutation,
  updateOfflineMutationState,
  type OfflineCustomerScope,
} from "@/lib/offline-customer-cache";
import type { TablesUpdate } from "@/integrations/supabase/types";

export type OfflineSyncResult = {
  synced: number;
  conflicts: number;
  remaining: number;
  stoppedByNetwork: boolean;
};

function isNetworkError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|network request|load failed|timeout|fetch failed/i.test(message);
}

/**
 * Replays encrypted customer mutations in FIFO order.
 * Every update is guarded by the exact updated_at value observed when queued,
 * so a newer server-side edit is never silently overwritten.
 */
export async function syncOfflineCustomerMutations(
  scope: OfflineCustomerScope,
): Promise<OfflineSyncResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { synced: 0, conflicts: 0, remaining: 0, stoppedByNetwork: true };
  }

  const queue = await readOfflineCustomerMutations(scope);
  let synced = 0;
  let conflicts = 0;
  let stoppedByNetwork = false;

  for (const item of queue) {
    if (item.state === "conflict") {
      conflicts += 1;
      continue;
    }

    try {
      if (item.kind === "delete") {
        const { data: images, error: imageReadError } = await supabase
          .from("invoices")
          .select("image_path")
          .eq("customer_id", item.customerId)
          .not("image_path", "is", null);
        if (imageReadError) throw imageReadError;

        const { data, error } = await supabase
          .from("customers")
          .delete()
          .eq("id", item.customerId)
          .eq("tenant_id", scope.tenantId)
          .eq("updated_at", item.expectedUpdatedAt)
          .select("id");
        if (error) throw error;
        if (!data?.length) {
          // A retry after an ambiguous network response is safe if the row is already gone.
          const { data: existing, error: lookupError } = await supabase
            .from("customers")
            .select("id")
            .eq("id", item.customerId)
            .eq("tenant_id", scope.tenantId)
            .maybeSingle();
          if (lookupError) throw lookupError;
          if (existing) {
            await updateOfflineMutationState(item.id, "conflict", "تم تعديل العميل على الخادم بعد حفظ العملية محليًا");
            conflicts += 1;
            continue;
          }
        }
        const paths = (images ?? []).map((row) => row.image_path).filter(Boolean) as string[];
        if (paths.length) {
          const { error: storageError } = await supabase.storage.from("invoice-images").remove(paths);
          if (storageError) console.warn("Offline sync: invoice image cleanup deferred", storageError);
        }
      } else {
        const patch = item.kind === "archive"
          ? {
              status: "archived",
              previous_status: String(item.payload.previousStatus ?? "active"),
              archived_at: String(item.payload.archivedAt ?? new Date().toISOString()),
            }
          : item.kind === "restore"
            ? {
                status: item.payload.previousStatus === "reserved" ? "reserved" : "active",
                archived_at: null,
                previous_status: null,
              }
            : item.payload.patch as TablesUpdate<"customers">;

        const { data, error } = await supabase
          .from("customers")
          .update(patch)
          .eq("id", item.customerId)
          .eq("tenant_id", scope.tenantId)
          .eq("updated_at", item.expectedUpdatedAt)
          .select("id");
        if (error) throw error;
        if (!data?.length) {
          await updateOfflineMutationState(item.id, "conflict", "تم تعديل العميل على الخادم بعد حفظ العملية محليًا");
          conflicts += 1;
          continue;
        }
      }

      await removeOfflineMutation(item.id);
      synced += 1;
    } catch (error) {
      if (isNetworkError(error) || (typeof navigator !== "undefined" && !navigator.onLine)) {
        stoppedByNetwork = true;
        break;
      }
      await updateOfflineMutationState(
        item.id,
        "conflict",
        error instanceof Error ? error.message : "تعذر تطبيق العملية على الخادم",
      );
      conflicts += 1;
    }
  }

  const remaining = (await readOfflineCustomerMutations(scope)).length;
  return { synced, conflicts, remaining, stoppedByNetwork };
}
