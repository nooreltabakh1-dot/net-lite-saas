import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

// Record workspace presence for merchants only. The RPC derives the tenant
// from the authenticated membership; clients cannot report another tenant.
export function TenantPresenceHeartbeat() {
  const pathname = useRouterState({ select: state => state.location.pathname });
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  useEffect(() => {
    let disposed = false;
    let inFlight = false;

    const beat = async () => {
      if (disposed || inFlight || document.visibilityState !== "visible" || !navigator.onLine) return;
      inFlight = true;
      try {
        if (disposed) return;
        const { error } = await (supabase as any).rpc("record_tenant_presence", { p_current_path: pathnameRef.current });
        if (error) console.warn("Tenant presence heartbeat failed", error);
      } catch (error) {
        console.warn("Tenant presence heartbeat failed", error);
      } finally {
        inFlight = false;
      }
    };

    void beat();
    const interval = window.setInterval(() => void beat(), 5 * 60_000);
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
  }, []);

  return null;
}
