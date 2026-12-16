import { createFileRoute, redirect, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { savePushSubscription } from "@/lib/push.functions";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app/shell";
import { isNetworkUnavailable, readOfflineAppState } from "@/lib/offline-app-state";

const LAST_NON_ASSISTANT_PATH_KEY = "nl-last-non-assistant-path-v1";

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
        // The root app already registers and updates /sw.js. Reuse its active
        // registration instead of issuing a second registration on every
        // authenticated app mount.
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
  const { user, isPlatformOwner } = Route.useRouteContext();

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

  return <><PushAccountSync /><AppShell initialOwner={{ userId: user.id, isOwner: isPlatformOwner }} /></>;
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
    // Owner access requires an online server-side TOTP check; offline cached
    // state is never sufficient to open platform data.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      // Offline tokens prove AAL2 but cannot prove which factor produced it.
      // Fail closed for the platform owner until the server can verify TOTP.
      if (readOfflineAppState(sessionUser.id)?.isPlatformOwner) {
        throw redirect({ to: "/auth", search: { redirect: location.href } });
      }
      return { user: sessionUser, isPlatformOwner: false };
    }

    try {
      const { data, error } = await supabase.auth.getUser();
      if (data.user) {
        // has_role() safely checks only the current user's role and remains
        // callable while the owner is still at AAL1, before the TOTP challenge.
        const { data: ownerRole, error: ownerRoleError } = await supabase.rpc("has_role", {
          _user_id: data.user.id,
          _role: "owner",
        });
        if (ownerRoleError) throw ownerRoleError;
        if (ownerRole === true) {
          // Require the same verified TOTP-backed owner check used by database
          // policies; AAL2 from a different factor must not unlock the platform.
          const { data: ownerVerified, error: ownerVerifyError } = await supabase.rpc("is_owner");
          if (ownerVerifyError || ownerVerified !== true) {
            throw redirect({ to: "/auth", search: { redirect: location.href } });
          }
        }
        // The role lookup above is authoritative for routing. Avoid a
        // second cached is_owner() read here: it could still hold the AAL1
        // result from immediately before a successful TOTP challenge.
        const owner = ownerRole === true;
        if (owner && !isPlatformPath) throw redirect({ to: "/platform" });
        return { user: data.user, isPlatformOwner: ownerRole === true };
      }
      if (error && isNetworkUnavailable(error)) {
        if (readOfflineAppState(sessionUser.id)?.isPlatformOwner) {
          throw redirect({ to: "/auth", search: { redirect: location.href } });
        }
        return { user: sessionUser, isPlatformOwner: false };
      }
    } catch (error) {
      if (isNetworkUnavailable(error)) {
        if (readOfflineAppState(sessionUser.id)?.isPlatformOwner) {
          throw redirect({ to: "/auth", search: { redirect: location.href } });
        }
        return { user: sessionUser, isPlatformOwner: false };
      }
      throw error;
    }
    throw redirect({ to: "/auth", search: { redirect: location.href } });
  },
  component: AuthenticatedApp,
});
