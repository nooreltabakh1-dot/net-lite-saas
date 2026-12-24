import { supabaseAdmin } from "@/integrations/supabase/client.server";

const db = supabaseAdmin as unknown as { from: (table: string) => any };

/**
 * The backup is assembled by one database function (platform_backup_dump) and
 * returned as a single jsonb value: building it table by table from the Worker
 * hit the subrequest limit. Credential tables are never read there, and
 * credential columns are stripped from every row.
 */
export type PlatformBackup = {
  meta: {
    format: "net-lite-platform-backup";
    schema_version: number;
    exported_at: string;
    tables: Record<string, number>;
    total_rows: number;
    merchant_accounts: number;
  };
  merchant_accounts: Array<Record<string, unknown>>;
  excluded: { tables: string[]; columns: string[] };
  tables: Record<string, Array<Record<string, unknown>>>;
};

export async function buildPlatformBackup(): Promise<PlatformBackup> {
  const { data, error } = await (db as any).rpc("platform_backup_dump");
  if (error) throw new Error("تعذر تجهيز النسخة الاحتياطية: " + error.message);
  if (!data || typeof data !== "object") throw new Error("النسخة الاحتياطية رجعت فاضية");
  return data as PlatformBackup;
}

export type BackupStatus = {
  stored: boolean;
  last_date: string | null;
  last_size_bytes: number | null;
  last_rows: number | null;
};

export async function getPlatformBackupStatus(): Promise<BackupStatus> {
  const { data: state, error } = await db.from("platform_backup_state")
    .select("last_download_at,last_size_bytes,last_rows").eq("id", true).maybeSingle();
  if (error) throw new Error("تعذر قراءة حالة النسخة الاحتياطية: " + error.message);
  return {
    stored: Boolean(state?.last_download_at),
    last_date: state?.last_download_at ? String(state.last_download_at) : null,
    last_size_bytes: state?.last_size_bytes ?? null,
    last_rows: state?.last_rows ?? null,
  };
}

/** Records the download so the page can show when it last happened and how big it was. */
export async function recordBackupDownload(bytes: number, rows: number, now = new Date()) {
  const { error } = await db.from("platform_backup_state").upsert({
    id: true,
    last_download_at: now.toISOString(),
    last_size_bytes: bytes,
    last_rows: rows,
    updated_at: now.toISOString(),
  });
  if (error) throw new Error("تعذر تسجيل النسخة الاحتياطية: " + error.message);
}
