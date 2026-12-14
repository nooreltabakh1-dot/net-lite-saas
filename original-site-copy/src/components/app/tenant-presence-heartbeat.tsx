import { useEffect } from "react";
import { useRouterState } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";

// Record workspace presence for merchants only. The RPC derives the tenant
// from the authenticated membership; clients cannot report another tenant.
export function TenantPresenceHeartbeat() {
  const pathname = useRouterState({ select: state => state.location.pathname });
  useEffect(() => {
    let disposed = false;
    let inFlight = false;

    const beat = async () => {
      if (disposed || inFlight || document.visibilityState !== "visible" || !navigator.onLine) return;
      inFlight = true;
      try {
        if (await isPlatformOwner()) return;
        if (disposed) return;
        const { error } = await (supabase as any).rpc("record_tenant_presence", { p_current_path: pathname });
        if (error) console.warn("Tenant presence heartbeat failed", error);
      } catch (error) {
        console.warn("Tenant presence heartbeat failed", error);
      } finally {
        inFlight = false;
      }
    };

    void beat();
    const interval = window.setInterval(() => void beat(), 45_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void beat();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", beat);

    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", beat);
    };
  }, [pathname]);

  return null;
}
