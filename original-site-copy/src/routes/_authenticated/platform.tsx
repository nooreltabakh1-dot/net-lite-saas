import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/platform")({
  beforeLoad: async () => {
    const { data, error } = await supabase.rpc("is_owner");
    if (error || data !== true) throw redirect({ to: "/dashboard" });
  },
  component: PlatformLayout,
});

function PlatformLayout() {
  return <Outlet />;
}
