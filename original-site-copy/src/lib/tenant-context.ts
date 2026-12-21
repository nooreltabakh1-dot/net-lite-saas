import { supabase } from "@/integrations/supabase/client";
import { isNetworkUnavailable, readOfflineAppState, writeOfflineAppState } from "@/lib/offline-app-state";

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
    queryFn: async (): Promise<TenantContext> => {
      try {
        const { data, error } = await (supabase as any).rpc("current_user_tenant_context");
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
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
    staleTime: 5 * 60_000,
  };
}
