import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { isPlatformOwner } from "@/lib/platform-access";

export const Route = createFileRoute("/_authenticated/platform")({
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
  },
  component: PlatformLayout,
});

function PlatformLayout() {
  return <Outlet />;
}
