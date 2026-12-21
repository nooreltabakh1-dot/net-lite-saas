import { supabase } from "@/integrations/supabase/client";

export const DEFAULT_PLATFORM_MAINTENANCE_MESSAGE =
  "الموقع تحت التحديث. نعمل حاليًا على تحديث وتطوير منصة نت لايت لتحسين تجربتك. نرجو المحاولة مرة أخرى لاحقًا. شكرًا لصبرك وثقتك في Net Lite.";

export type PlatformMaintenanceStatus = {
  enabled: boolean;
  message: string;
  allowed: boolean;
};

/** One server decision supplies both the maintenance banner and access gate. */
export async function getPlatformMaintenanceStatus(): Promise<PlatformMaintenanceStatus> {
  const { data, error } = await (supabase as any).rpc("get_platform_maintenance_context");
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row.enabled !== "boolean" || typeof row.allowed !== "boolean") {
    throw new Error("تعذر التحقق من حالة صيانة المنصة");
  }
  return {
    enabled: row.enabled,
    allowed: row.allowed,
    message: typeof row.message === "string" && row.message.trim()
      ? row.message.trim()
      : DEFAULT_PLATFORM_MAINTENANCE_MESSAGE,
  };
}
