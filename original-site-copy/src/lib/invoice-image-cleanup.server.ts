import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * Process one leased batch of invoice-image cleanup records.
 * Storage errors throw before queue rows are completed so the lease can expire
 * and a later run can retry the same objects.
 */
export async function cleanupInvoiceImageQueue() {
  const { data, error } = await (supabaseAdmin as any).rpc("claim_invoice_image_cleanup_batch", {
    p_limit: 100,
  });
  if (error) throw new Error(`Could not claim invoice image cleanup batch: ${error.message}`);
  if (!data?.length) return { claimed: 0, deleted: 0 };

  const rows = data as Array<{ id: string; path: string; claim_token: string }>;
  const claimToken = rows[0]?.claim_token;
  if (!claimToken || rows.some((row) => row.claim_token !== claimToken || !row.path?.trim())) {
    throw new Error("Invoice image cleanup batch returned invalid claim data");
  }

  const paths = [...new Set(rows.map((row) => row.path))];
  const { error: storageError } = await supabaseAdmin.storage.from("invoice-images").remove(paths);
  if (storageError) throw new Error(`Invoice image Storage cleanup failed: ${storageError.message}`);

  const { data: completedCount, error: completeError } = await (supabaseAdmin as any).rpc("complete_invoice_image_cleanup", {
    p_ids: rows.map((row) => row.id),
    p_claim_token: claimToken,
  });
  if (completeError) throw new Error(`Invoice image cleanup queue completion failed: ${completeError.message}`);
  if (completedCount !== rows.length) {
    throw new Error(`Invoice image cleanup completed ${String(completedCount)} of ${rows.length} claimed queue rows`);
  }

  return { claimed: rows.length, deleted: paths.length };
}
