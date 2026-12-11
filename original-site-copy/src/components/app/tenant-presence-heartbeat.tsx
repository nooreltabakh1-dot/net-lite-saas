import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";

// A lightweight workspace heartbeat. The RPC derives the tenant from the
// authenticated membership, so clients cannot report presence for another tenant.
export function TenantPresenceHeartbeat() {
  useEffect(() => {
    let disposed = false;
    let inFlight = false;

    const beat = async () => {
      if (disposed || inFlight || document.visibilityState !== "visible" || !navigator.onLine) return;
      inFlight = true;
      try {
        const { error } = await (supabase as any).rpc("record_tenant_presence");
        if (error) console.warn("Tenant presence heartbeat failed", error);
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
  }, []);

  return null;
}
