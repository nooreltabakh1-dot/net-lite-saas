import { supabase } from "@/integrations/supabase/client";

export const DEFAULT_PLATFORM_MAINTENANCE_MESSAGE =
  "الموقع تحت التحديث. نعمل حاليًا على تحديث وتطوير منصة نت لايت لتحسين تجربتك. نرجو المحاولة مرة أخرى لاحقًا. شكرًا لصبرك وثقتك في Net Lite.";

export type PlatformMaintenanceStatus = {
  enabled: boolean;
  message: string;
  allowed: boolean;
};

const MAINTENANCE_FRESH_MS = 30_000;
const MAINTENANCE_STALE_MS = 15_000;

let cached: { value: PlatformMaintenanceStatus; at: number } | null = null;
let inFlight: Promise<PlatformMaintenanceStatus> | null = null;
let cacheGeneration = 0;

export function resetPlatformMaintenanceCache(): void {
  cacheGeneration += 1;
  cached = null;
  inFlight = null;
}

function refreshPlatformMaintenanceStatus(): Promise<PlatformMaintenanceStatus> {
  if (inFlight) return inFlight;

  const generation = cacheGeneration;
  const request = (async () => {
    const { data, error } = await supabase.rpc("get_platform_maintenance_context");
    if (error) throw error;
    const row = data?.[0];
    if (!row || typeof row.enabled !== "boolean" || typeof row.allowed !== "boolean") {
      throw new Error("تعذر التحقق من حالة صيانة المنصة");
    }
    const value: PlatformMaintenanceStatus = {
      enabled: row.enabled,
      allowed: row.allowed,
      message: typeof row.message === "string" && row.message.trim()
        ? row.message.trim()
        : DEFAULT_PLATFORM_MAINTENANCE_MESSAGE,
    };
    if (generation === cacheGeneration) cached = { value, at: Date.now() };
    return value;
  })();

  inFlight = request;
  void request.finally(() => {
    if (inFlight === request) inFlight = null;
  }).catch(() => {
    // The original promise remains responsible for propagating RPC failures.
  });
  return request;
}

/** One server decision supplies both the maintenance banner and access gate. */
export async function getPlatformMaintenanceStatus(): Promise<PlatformMaintenanceStatus> {
  if (cached) {
    const age = Date.now() - cached.at;
    if (age < MAINTENANCE_FRESH_MS) return cached.value;

    // Keep stale status available while one background refresh checks for changes.
    // The extra stale window documents the tolerated stale period; older entries
    // are also served immediately because the refresh is deliberately non-blocking.
    const beyondStaleWindow = age >= MAINTENANCE_FRESH_MS + MAINTENANCE_STALE_MS;
    void refreshPlatformMaintenanceStatus().then((value) => {
      if (value.enabled && !value.allowed && typeof window !== "undefined") {
        window.dispatchEvent(new Event("net-lite-maintenance-changed"));
      }
    }).catch(() => {
      // A background refresh never replaces the last known status with a failure.
    });
    if (beyondStaleWindow) return cached.value;
    return cached.value;
  }

  if (inFlight) return inFlight;
  return refreshPlatformMaintenanceStatus();
}
