import { supabase } from "@/integrations/supabase/client";

export const DEFAULT_PLATFORM_MAINTENANCE_MESSAGE =
  "الموقع تحت التحديث. نعمل حاليًا على تحديث وتطوير منصة نت لايت لتحسين تجربتك. نرجو المحاولة مرة أخرى لاحقًا. شكرًا لصبرك وثقتك في Net Lite.";

export type PlatformMaintenanceStatus = {
  enabled: boolean;
  message: string;
};

function isMissingMaintenanceFunction(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown; details?: unknown };
  return candidate.code === "PGRST202"
    || candidate.code === "42883"
    || /get_platform_maintenance_status.*does not exist|could not find the function.*get_platform_maintenance_status/i
      .test(String(candidate.message ?? candidate.details ?? ""));
}

/**
 * A missing RPC means the compatible database migration has not been applied
 * yet. Treat that one deployment-order case as maintenance disabled; all
 * other failures are surfaced so callers can fail closed.
 */
export async function getPlatformMaintenanceStatus(): Promise<PlatformMaintenanceStatus> {
  const { data, error } = await (supabase as any).rpc("get_platform_maintenance_status");
  if (error) {
    if (isMissingMaintenanceFunction(error)) {
      return { enabled: false, message: DEFAULT_PLATFORM_MAINTENANCE_MESSAGE };
    }
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  return {
    enabled: row?.enabled === true,
    message: typeof row?.message === "string" && row.message.trim()
      ? row.message.trim()
      : DEFAULT_PLATFORM_MAINTENANCE_MESSAGE,
  };
}

export async function isPlatformMaintenanceAccessAllowed(): Promise<boolean> {
  const { data, error } = await (supabase as any).rpc("is_platform_maintenance_allowed");
  if (error) {
    if (isMissingMaintenanceFunction(error)) return true;
    throw error;
  }
  return data === true;
}
