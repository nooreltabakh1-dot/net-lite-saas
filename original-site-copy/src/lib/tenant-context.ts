import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isNetworkUnavailable, readOfflineAppState, writeOfflineAppState } from "@/lib/offline-app-state";
import { isWeTenantSlug, renewalDaysForSlug, secondRenewalDay, type CycleDay } from "@/lib/rules";

export type TenantContext = {
  current_tenant_id: string | null;
  current_user_tenant_status: string | null;
  current_user_tenant_suspension_reason: string | null;
  current_user_tenant_deletion_status: "storage_pending" | "auth_pending" | "completed" | null;
  is_tenant_admin: boolean;
  tenant_slug: string | null;
};

export const tenantContextQueryKey = ["tenant-context"] as const;

export function tenantContextQuery() {
  return {
    queryKey: tenantContextQueryKey,
    // The authenticated layout fetches this context on every navigation. The app
    // shell already re-checks it on window focus and reconnect, so a short
    // staleTime keeps navigation from paying a round trip for unchanged context.
    staleTime: 30_000,
    queryFn: async (): Promise<TenantContext> => {
      try {
        const { data, error } = await supabase.rpc("current_user_tenant_context");
        if (error) throw error;
        const row = data?.[0];
        if (!row || typeof row.is_tenant_admin !== "boolean") {
          throw new Error("تعذر التحقق من سياق النشاط الحالي");
        }
        const context: TenantContext = {
          current_tenant_id: typeof row.current_tenant_id === "string" ? row.current_tenant_id : null,
          current_user_tenant_status: typeof row.current_user_tenant_status === "string" ? row.current_user_tenant_status : null,
          current_user_tenant_suspension_reason: typeof row.current_user_tenant_suspension_reason === "string" ? row.current_user_tenant_suspension_reason : null,
          current_user_tenant_deletion_status: row.current_user_tenant_deletion_status === "storage_pending"
            || row.current_user_tenant_deletion_status === "auth_pending"
            || row.current_user_tenant_deletion_status === "completed"
            ? row.current_user_tenant_deletion_status
            : null,
          is_tenant_admin: row.is_tenant_admin,
          tenant_slug: typeof row.tenant_slug === "string" ? row.tenant_slug : null,
        };
        // The context call already carries the tenant id, so the shell never
        // has to ask for it a second time in the same page load.
        rememberTenantIdFromContext(context.current_tenant_id);
        const { data: sessionData } = await supabase.auth.getSession();
        const userId = sessionData.session?.user.id;
        if (userId) {
          writeOfflineAppState(userId, {
            isTenantAdmin: context.is_tenant_admin,
            tenantStatus: context.current_user_tenant_status,
          });
        }
        return context;
      } catch (error) {
        const { data: sessionData } = await supabase.auth.getSession();
        const userId = sessionData.session?.user.id;
        const cached = userId ? readOfflineAppState(userId) : null;
        const offline = typeof navigator !== "undefined" && !navigator.onLine;
        if (cached?.isTenantAdmin === true && (offline || isNetworkUnavailable(error))) {
          return {
            current_tenant_id: null,
            current_user_tenant_status: cached.tenantStatus ?? null,
            current_user_tenant_suspension_reason: null,
            current_user_tenant_deletion_status: null,
            is_tenant_admin: true,
            tenant_slug: null,
          };
        }
        throw error;
      }
    },
    networkMode: "always" as const,
    staleTime: 60_000,
  };
}


let contextTenantId: string | null = null;
let contextTenantIdAt = 0;

/**
 * Keeps the id the context call returned, so asking for the tenant and asking
 * for its context is one round trip instead of two.
 */
export function rememberTenantIdFromContext(id: string | null): void {
  contextTenantId = id;
  contextTenantIdAt = Date.now();
}

let currentTenantIdInFlight: Promise<string | null> | null = null;
let currentTenantIdCachedValue: string | null = null;
let currentTenantIdCachedAt = 0;
let currentTenantIdCacheGeneration = 0;

/** Resolve the active tenant once per minute, sharing any concurrent RPC request. */
export function resolveCurrentTenantId(): Promise<string | null> {
  if (Date.now() - contextTenantIdAt < 60_000) {
    return Promise.resolve(contextTenantId);
  }
  if (Date.now() - currentTenantIdCachedAt < 60_000) {
    return Promise.resolve(currentTenantIdCachedValue);
  }
  if (currentTenantIdInFlight) return currentTenantIdInFlight;

  const generation = currentTenantIdCacheGeneration;
  const request = (async () => {
    const { data, error } = await supabase.rpc("current_tenant_id");
    if (error) throw error;
    const tenantId = typeof data === "string" ? data : null;
    if (generation === currentTenantIdCacheGeneration) {
      currentTenantIdCachedValue = tenantId;
      currentTenantIdCachedAt = Date.now();
    }
    return tenantId;
  })();
  currentTenantIdInFlight = request;
  void request.finally(() => {
    if (currentTenantIdInFlight === request) currentTenantIdInFlight = null;
  }).catch(() => undefined);
  return request;
}

/** Clear both the cached tenant id and any in-flight request. */
export function resetCurrentTenantIdCache(): void {
  contextTenantIdAt = 0;
  currentTenantIdCacheGeneration += 1;
  currentTenantIdInFlight = null;
  currentTenantIdCachedValue = null;
  currentTenantIdCachedAt = 0;
}

/** Renewal days of the active section: WE renews on the 1st and 16th, Etisalat on the 1st and 15th. */
export function useRenewalDays(): { slug: string | null; days: readonly CycleDay[]; secondDay: 15 | 16; isWe: boolean } {
  const { data } = useQuery(tenantContextQuery());
  const slug = data?.tenant_slug ?? null;
  return { slug, days: renewalDaysForSlug(slug), secondDay: secondRenewalDay(slug), isWe: isWeTenantSlug(slug) };
}
