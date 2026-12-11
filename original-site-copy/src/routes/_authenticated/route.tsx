import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app/shell";
import { TenantPresenceHeartbeat } from "@/components/app/tenant-presence-heartbeat";
import { isNetworkUnavailable } from "@/lib/offline-app-state";

function AuthenticatedApp() {
  return <><TenantPresenceHeartbeat /><AppShell /></>;
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const sessionUser = sessionData.session?.user;
    if (sessionError || !sessionUser) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }

    // Use the locally persisted session only to render the cached shell offline.
    // Server mutations still require a valid server session after connectivity returns.
    if (typeof navigator !== "undefined" && !navigator.onLine) return { user: sessionUser };
    try {
      const { data, error } = await supabase.auth.getUser();
      if (data.user) return { user: data.user };
      if (error && isNetworkUnavailable(error)) return { user: sessionUser };
    } catch (error) {
      if (isNetworkUnavailable(error)) return { user: sessionUser };
      throw error;
    }
    throw redirect({ to: "/auth", search: { redirect: location.href } });
  },
  component: AuthenticatedApp,
});
