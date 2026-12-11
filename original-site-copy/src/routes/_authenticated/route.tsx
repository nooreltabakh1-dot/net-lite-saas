import { createFileRoute, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app/shell";
import { TenantPresenceHeartbeat } from "@/components/app/tenant-presence-heartbeat";
import { isNetworkUnavailable, readOfflineAppState } from "@/lib/offline-app-state";
import { isPlatformOwner } from "@/lib/platform-access";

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

    // The owner may use the platform assistant and account/security settings; all merchant workspace routes remain blocked.
    const isPlatformPath = location.pathname === "/platform" || location.pathname.startsWith("/platform/") || location.pathname === "/assistant" || location.pathname.startsWith("/assistant/") || location.pathname === "/settings";

    // Keep the owner out of every merchant route, including direct URLs.
    // When offline, use only this user's cached owner flag; never share it across accounts.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (readOfflineAppState(sessionUser.id)?.isPlatformOwner && !isPlatformPath) {
        throw redirect({ to: "/platform" });
      }
      return { user: sessionUser };
    }

    try {
      const { data, error } = await supabase.auth.getUser();
      if (data.user) {
        let owner = false;
        try {
          owner = await isPlatformOwner();
        } catch (ownerError) {
          const cached = readOfflineAppState(sessionUser.id);
          if (cached?.isPlatformOwner !== undefined && isNetworkUnavailable(ownerError)) {
            owner = cached.isPlatformOwner;
          } else {
            throw ownerError;
          }
        }
        if (owner && !isPlatformPath) throw redirect({ to: "/platform" });
        return { user: data.user };
      }
      if (error && isNetworkUnavailable(error)) {
        if (readOfflineAppState(sessionUser.id)?.isPlatformOwner && !isPlatformPath) {
          throw redirect({ to: "/platform" });
        }
        return { user: sessionUser };
      }
    } catch (error) {
      if (isNetworkUnavailable(error)) {
        if (readOfflineAppState(sessionUser.id)?.isPlatformOwner && !isPlatformPath) {
          throw redirect({ to: "/platform" });
        }
        return { user: sessionUser };
      }
      throw error;
    }
    throw redirect({ to: "/auth", search: { redirect: location.href } });
  },
  component: AuthenticatedApp,
});
