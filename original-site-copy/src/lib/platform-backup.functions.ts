import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { buildPlatformBackup, getPlatformBackupStatus, recordBackupDownload } from "./platform-backup.server";

async function assertOwner(context: { supabase: { rpc: (name: string) => Promise<{ data: unknown; error: { message: string } | null }> } }) {
  const owner = await context.supabase.rpc("is_owner");
  if (owner.error) throw new Error(owner.error.message);
  if (owner.data !== true) throw new Error("غير مصرح");
}

/** Full platform backup as a downloadable file. Owner only, no secrets inside. */
export const downloadPlatformBackup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context as never);
    const payload = await buildPlatformBackup();
    const content = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(content).byteLength;
    await recordBackupDownload(bytes, payload.meta.total_rows);
    const stamp = payload.meta.exported_at.replace(/[:.]/g, "-").slice(0, 16);
    return {
      filename: "net-lite-backup-" + stamp + ".json",
      content,
      rows: payload.meta.total_rows,
      tables: Object.keys(payload.tables).length,
      accounts: payload.merchant_accounts.length,
    };
  });

/** Last daily backup: date, size and result, for the owner backup page. */
export const platformBackupStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertOwner(context as never);
    return getPlatformBackupStatus();
  });
