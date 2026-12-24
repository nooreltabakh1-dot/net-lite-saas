import { supabaseAdmin } from "@/integrations/supabase/client.server";

const db = supabaseAdmin as unknown as { from: (table: string) => any };

/**
 * Business tables included in the platform backup. Everything a restore needs to
 * rebuild the site, minus anything that is a credential.
 */
export const BACKUP_TABLES = [
  "subscriptions",
  "invoices",
  "customers",
  "tenant_assistant_threads",
  "package_history",
  "tenant_applications",
  "tenant_settings",
  "user_notifications",
  "platform_subscription_requests",
  "tenant_section_requests",
  "platform_whatsapp_sends",
  "tenant_account_deletion_jobs",
  "assistant_recipients",
  "packages",
  "platform_audit_log",
  "tenants",
  "family_groups",
  "whatsapp_incoming_messages",
  "user_notification_event_keys",
  "tenant_memberships",
  "merchant_issue_reports",
  "tenant_application_onboarding",
  "invoice_skips",
  "platform_revenue_entries",
  "platform_feature_rollouts",
  "platform_announcements",
  "assistant_actions",
  "platform_tenant_presence",
  "notification_preferences",
  "tenant_account_deletion_storage_items",
  "user_roles",
  "platform_plans",
  "platform_subscriptions",
  "merchant_price_links",
  "platform_assistant_settings",
  "platform_maintenance_settings",
  "tenant_assistant_preferences",
  "platform_payment_methods",
  "platform_settings",
  "platform_billing_settings",
  "account_access_support_messages",
  "platform_whatsapp_templates",
  "account_assistant_settings",
  "assistant_settings",
  "allowed_emails",
  "platform_card_payments",
  "app_settings",
  "invoice_image_cleanup_queue",
  "platform_maintenance_exemptions",
  "platform_release_settings",
  "platform_assistant_logs",
  "tenant_backup_state",
  "tenant_access_epoch"
] as const;

/**
 * Never exported: device tokens, WhatsApp sessions and connections, and the
 * platform account links. They are credentials, not business data, and a restore
 * reconnects them instead of replaying them.
 */
export const BACKUP_EXCLUDED_TABLES = [
  "push_subscriptions",
  "pending_application_push_subscriptions",
  "fcm_tokens",
  "family_discount_push_tokens",
  "push_registration_attempts",
  "tenant_whatsapp_sessions",
  "account_whatsapp_connections",
  "tenant_whatsapp_connection_assignments",
  "platform_whatsapp_settings",
  "platform_account_links",
  "family_discount_push_subscriptions",
  "family_discount_push_deliveries",
  "whatsapp_booking_send_claims",
  "whatsapp_ignored_sessions",
  "whatsapp_ai_limits",
  "whatsapp_ai_handovers",
  "tenant_whatsapp_ai_settings",
  "tenant_user_context",
  "dashboard_stats_cache",
  "dashboard_stats_stamp"
] as const;

/** Columns dropped from any exported row, even inside an included table. */
export const BACKUP_SECRET_COLUMNS = ["encrypted_api_key", "omdaa_session_id", "claim_token"] as const;

const SECRET_COLUMN_PATTERN = /(^encrypted_api_key$)|(^omdaa_session_id$)|(^claim_token$)|(_token_hash$)|(^push_registration_token)/;

export const BACKUP_RETENTION_DAYS = 14;
const PAGE_SIZE = 1000;

function stripSecrets(row: Record<string, unknown>) {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SECRET_COLUMN_PATTERN.test(key)) continue;
    clean[key] = value;
  }
  return clean;
}

export type PlatformBackup = {
  meta: {
    format: "net-lite-platform-backup";
    schema_version: number;
    exported_at: string;
    tables: Record<string, number>;
    total_rows: number;
  };
  merchant_accounts: Array<Record<string, unknown>>;
  excluded: { tables: readonly string[]; columns: readonly string[] };
  tables: Record<string, Array<Record<string, unknown>>>;
};

export async function loadMerchantAccounts() {
  const { data, error } = await (db as any).rpc("platform_merchant_accounts");
  if (error) throw new Error("تعذر قراءة حسابات التجار: " + error.message);
  return (data ?? []) as Array<Record<string, unknown>>;
}

export async function buildPlatformBackup(now = new Date()): Promise<PlatformBackup> {
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  const counts: Record<string, number> = {};
  let total = 0;

  for (const table of BACKUP_TABLES) {
    const rows: Array<Record<string, unknown>> = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await db.from(table).select("*").range(from, from + PAGE_SIZE - 1);
      if (error) throw new Error("تعذر قراءة جدول " + table + ": " + error.message);
      const page = (data ?? []) as Array<Record<string, unknown>>;
      for (const row of page) rows.push(stripSecrets(row));
      if (page.length < PAGE_SIZE) break;
    }
    tables[table] = rows;
    counts[table] = rows.length;
    total += rows.length;
  }

  return {
    meta: {
      format: "net-lite-platform-backup",
      schema_version: 1,
      exported_at: now.toISOString(),
      tables: counts,
      total_rows: total,
    },
    merchant_accounts: await loadMerchantAccounts(),
    excluded: { tables: BACKUP_EXCLUDED_TABLES, columns: BACKUP_SECRET_COLUMNS },
    tables,
  };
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
