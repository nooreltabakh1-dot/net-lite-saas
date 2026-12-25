import { createFileRoute, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { savePushSubscription } from "@/lib/push.functions";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app/shell";
import { isNetworkUnavailable, readOfflineAppState } from "@/lib/offline-app-state";
import { getPlatformMaintenanceStatus, resetPlatformMaintenanceCache } from "@/lib/platform-maintenance";
import { getPlatformOwnerVerdict } from "@/lib/platform-access";
import { tenantContextQuery, type TenantContext } from "@/lib/tenant-context";

const LAST_NON_ASSISTANT_PATH_KEY = "nl-last-non-assistant-path-v1";

function PushAccountSync() {
  const saveSubscription = useServerFn(savePushSubscription);

  useEffect(() => {
    let active = true;
    let syncing = false;
    const syncActiveAccount = async () => {
      if (syncing || !active) return;
      syncing = true;
      try {
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
        if (Notification.permission !== "granted") return;
        // The root app owns service-worker registration. Link the existing
        // subscription once on entry and again only when a different account signs in.
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        if (!active || !subscription) return;
        const json = subscription.toJSON();
        if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;
        await saveSubscription({
          data: {
            endpoint: json.endpoint,
            expirationTime: subscription.expirationTime,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
            userAgent: navigator.userAgent,
          },
        });
      } catch (error) {
        // Account/device synchronization is best-effort; never block app startup.
        console.warn("[Push account sync] could not link this device to the active account", error);
      } finally {
        syncing = false;
      }
    };

    void syncActiveAccount();
    const { data: { subscription: authSubscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") void syncActiveAccount();
    });
    return () => {
      active = false;
      authSubscription.unsubscribe();
    };
  }, [saveSubscription]);

  return null;
}
function MaintenanceSessionGuard() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  useEffect(() => {
    let active = true;
    let checking = false;
    const verifyAccess = async () => {
      if (!active || checking) return;
      checking = true;
      try {
        const status = await getPlatformMaintenanceStatus();
        if (status.enabled && !status.allowed) {
          // Remove in-memory merchant data before leaving the authenticated shell.
          // Keep the encrypted offline database intact so pending offline work is not lost.
          queryClient.clear();
          resetPlatformMaintenanceCache();
          await navigate({ to: "/maintenance", replace: true });
        }
      } catch {
        // Fail closed if the platform cannot verify whether maintenance is active.
        queryClient.clear();
        resetPlatformMaintenanceCache();
        await navigate({ to: "/maintenance", replace: true });
      } finally {
        checking = false;
      }
    };

    void verifyAccess();
    // The maintenance decision behind this check is cached for a minute, so a
    // three-second timer only re-asked for an answer that had not changed and
    // kept the phone awake for it. The visibility listener below still runs the
    // check the moment a merchant comes back to the tab.
    const interval = window.setInterval(() => void verifyAccess(), 30_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void verifyAccess();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [navigate, queryClient]);

  return null;
}
function AuthenticatedApp() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { user, isPlatformOwner } = Route.useRouteContext();
  const [maintenanceAccessVerified, setMaintenanceAccessVerified] = useState(false);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // Never render the merchant shell until the current maintenance state and
  // this account's exemption have been verified. This prevents a brief flash
  // of cached merchant data when maintenance is enabled during an open session.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const status = await getPlatformMaintenanceStatus();
        if (!status.enabled || status.allowed) {
          if (active) setMaintenanceAccessVerified(true);
          return;
        }
      } catch {
        // A failed verification must never reveal the authenticated workspace.
      }
      if (!active) return;
      queryClient.clear();
      resetPlatformMaintenanceCache();
      await navigate({ to: "/maintenance", replace: true });
    })();
    return () => { active = false; };
  }, [navigate, queryClient, user.id]);

  // Keep the last authenticated section outside the assistant. The assistant's
  // own routes (including its key/settings page) must never replace this value.
  useEffect(() => {
    if (pathname === "/assistant" || pathname.startsWith("/assistant/")) return;
    try {
      window.sessionStorage.setItem(LAST_NON_ASSISTANT_PATH_KEY, pathname);
    } catch {
      // Navigation history is an enhancement; the role-aware fallback still works.
    }
  }, [pathname]);

  if (!maintenanceAccessVerified) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-5 text-foreground" dir="rtl">
        <p className="text-sm text-muted-foreground">جارٍ التحقق من صلاحية الدخول...</p>
      </main>
    );
  }

  return <><MaintenanceSessionGuard /><PushAccountSync /><AppShell initialOwner={{ userId: user.id, isOwner: isPlatformOwner }} /></>;
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location, context }) => {
    let maintenance: Awaited<ReturnType<typeof getPlatformMaintenanceStatus>>;
    try {
      maintenance = await getPlatformMaintenanceStatus();
    } catch {
      resetPlatformMaintenanceCache();
      throw redirect({ to: "/maintenance" });
    }

    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    const sessionUser = sessionData.session?.user;
    if (sessionError || !sessionUser) {
      if (maintenance.enabled) {
        resetPlatformMaintenanceCache();
        throw redirect({ to: "/maintenance" });
      }
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }

    let tenantContext: TenantContext;
    try {
      tenantContext = await context.queryClient.fetchQuery(tenantContextQuery());
    } catch {
      if (maintenance.enabled) resetPlatformMaintenanceCache();
      throw redirect({ to: maintenance.enabled ? "/maintenance" : "/auth", search: { redirect: location.href } });
    }

    // current_tenant_id() intentionally returns NULL for platform owners.
    // Only this cached context warrants the owner check, which asks has_role and
    // is_owner together in one cached round trip instead of two in a row.
    const mightBePlatformOwner = tenantContext.current_tenant_id === null
      && tenantContext.current_user_tenant_deletion_status === null;
    let ownerRole = false;
    let ownerVerified = false;
    if (mightBePlatformOwner) {
      try {
        const verdict = await getPlatformOwnerVerdict(sessionUser.id);
        ownerRole = verdict.role;
        ownerVerified = verdict.verified;
      } catch {
        if (maintenance.enabled) resetPlatformMaintenanceCache();
        throw redirect({ to: maintenance.enabled ? "/maintenance" : "/auth", search: { redirect: location.href } });
      }
    }

    if (maintenance.enabled) {
      if (ownerRole) {
        try {
          const { data, error } = await (supabase as any).rpc("is_platform_owner_verified");
          if (error) throw error;
          ownerVerified = data === true;
        } catch {
          resetPlatformMaintenanceCache();
          throw redirect({ to: "/maintenance" });
        }
        if (!ownerVerified) throw redirect({ to: "/auth", search: { redirect: location.href } });
      } else if (!maintenance.allowed) {
        resetPlatformMaintenanceCache();
        throw redirect({ to: "/maintenance" });
      }
    }

    const isPlatformPath = location.pathname === "/platform" || location.pathname.startsWith("/platform/")
      || location.pathname === "/assistant" || location.pathname.startsWith("/assistant/")
      || location.pathname === "/settings";

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (ownerRole || readOfflineAppState(sessionUser.id)?.isPlatformOwner) {
        throw redirect({ to: "/auth", search: { redirect: location.href } });
      }
      return { user: sessionUser, isPlatformOwner: false };
    }

    if (ownerRole && !ownerVerified) {
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }

    if (ownerRole && !isPlatformPath) throw redirect({ to: "/platform" });
    return { user: sessionUser, isPlatformOwner: ownerRole };
  },
  component: AuthenticatedApp,
});
