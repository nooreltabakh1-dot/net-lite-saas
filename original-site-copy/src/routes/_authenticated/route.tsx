import { createFileRoute, redirect, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { savePushSubscription } from "@/lib/push.functions";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app/shell";
import { TenantPresenceHeartbeat } from "@/components/app/tenant-presence-heartbeat";
import { isNetworkUnavailable, readOfflineAppState } from "@/lib/offline-app-state";
import { isPlatformOwner } from "@/lib/platform-access";

const LAST_NON_ASSISTANT_PATH_KEY = "nl-last-non-assistant-path-v1";

async function hasOwnerMfaSession(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return !error && data.currentLevel === "aal2" && data.nextLevel === "aal2";
}

function PushAccountSync() {
  const saveSubscription = useServerFn(savePushSubscription);

  useEffect(() => {
    let active = true;
    let syncing = false;
    const syncActiveAccount = async () => {
      if (syncing) return;
      syncing = true;
      try {
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
        if (Notification.permission !== "granted") return;
        const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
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
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void syncActiveAccount();
    };
    window.addEventListener("focus", syncActiveAccount);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.removeEventListener("focus", syncActiveAccount);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [saveSubscription]);

  return null;
}
function AuthenticatedApp() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });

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

  return <><PushAccountSync /><TenantPresenceHeartbeat /><AppShell /></>;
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
    // Offline owner access is allowed only when the locally held Auth token
    // already carries AAL2. The database independently enforces this claim.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      if (readOfflineAppState(sessionUser.id)?.isPlatformOwner) {
        if (!(await hasOwnerMfaSession())) {
          throw redirect({ to: "/auth", search: { redirect: location.href } });
        }
        if (!isPlatformPath) throw redirect({ to: "/platform" });
      }
      return { user: sessionUser };
    }

    try {
      const { data, error } = await supabase.auth.getUser();
      if (data.user) {
        const { data: ownerRole, error: ownerRoleError } = await supabase.from("user_roles")
          .select("role").eq("user_id", data.user.id).eq("role", "owner").maybeSingle();
        if (ownerRoleError) throw ownerRoleError;
        if (ownerRole) {
          // Require the same verified TOTP-backed owner check used by database
          // policies; AAL2 from a different factor must not unlock the platform.
          const { data: ownerVerified, error: ownerVerifyError } = await supabase.rpc("is_owner");
          if (ownerVerifyError || ownerVerified !== true) {
            throw redirect({ to: "/auth", search: { redirect: location.href } });
          }
        }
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
        if (readOfflineAppState(sessionUser.id)?.isPlatformOwner) {
          if (!(await hasOwnerMfaSession())) throw redirect({ to: "/auth", search: { redirect: location.href } });
          if (!isPlatformPath) throw redirect({ to: "/platform" });
        }
        return { user: sessionUser };
      }
    } catch (error) {
      if (isNetworkUnavailable(error)) {
        if (readOfflineAppState(sessionUser.id)?.isPlatformOwner) {
          if (!(await hasOwnerMfaSession())) throw redirect({ to: "/auth", search: { redirect: location.href } });
          if (!isPlatformPath) throw redirect({ to: "/platform" });
        }
        return { user: sessionUser };
      }
      throw error;
    }
    throw redirect({ to: "/auth", search: { redirect: location.href } });
  },
  component: AuthenticatedApp,
});
