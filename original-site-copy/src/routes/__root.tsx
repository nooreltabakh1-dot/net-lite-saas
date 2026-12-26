import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  redirect,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { DirectionProvider } from "@radix-ui/react-direction";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { getPlatformMaintenanceStatus, resetPlatformMaintenanceCache } from "@/lib/platform-maintenance";
import { AppReadyOverlay } from "@/components/app/app-ready-overlay";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { clearOfflineCustomerCache } from "../lib/offline-customer-cache";
import { clearOfflineAppState } from "../lib/offline-app-state";

let hasHandledControllerChange = false;
let hasPendingControllerReload = false;

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">الصفحة غير موجودة</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          الصفحة التي تبحث عنها غير موجودة.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            الرئيسية
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();

  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          تعذر تحميل الصفحة
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          حدث خطأ غير متوقع. حاول مرة أخرى أو ارجع للرئيسية.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            حاول مرة أخرى
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            الرئيسية
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  beforeLoad: async ({ location }) => {
    if (typeof window === "undefined") return;
    if (location.pathname === "/maintenance") return;
    let maintenance;
    try {
      maintenance = await getPlatformMaintenanceStatus();
    } catch {
      resetPlatformMaintenanceCache();
      throw redirect({ to: "/maintenance", replace: true });
    }
    if (!maintenance.enabled) return;
    if (
      location.pathname === "/auth" &&
      (location.search as { maintenance_owner?: string }).maintenance_owner === "1"
    ) return;
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (data.session && maintenance.allowed) return;
    } catch {
      // Unknown sessions never bypass maintenance.
    }
    resetPlatformMaintenanceCache();
    throw redirect({ to: "/maintenance", replace: true });
  },
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      // interactive-widget: the keyboard shrinks only the visual viewport, not the
      // layout. That is what keeps a bottom navigation bar exactly where it is
      // when the keyboard opens - a bar that rides up over the content is worse
      // than one the keyboard covers. Anything that has to stay visible above
      // the keyboard reads window.visualViewport itself: the assistant composer
      // does, in components/assistant/chat.tsx, and falls back to sitting at the
      // bottom of the screen when the browser has no visualViewport.
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-visual" },
      { title: "Net Lite – نت لايت | إدارة العملاء والاشتراكات" },
      { name: "description", content: "لوحة تحكم Net Lite لإدارة العملاء والباقات والتجديدات والفواتير والمديونيات." },
      { name: "theme-color", content: "#fff1f1" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Net Lite" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { property: "og:title", content: "Net Lite – نت لايت" },
      { property: "og:description", content: "لوحة تحكم Net Lite لإدارة العملاء والاشتراكات والفواتير." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/icons/net-lite-official-192.png", type: "image/png", sizes: "192x192" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/icons/net-lite-official-192.png" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if(localStorage.getItem('nl-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}`,
          }}
        />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  const [maintenanceGateReady, setMaintenanceGateReady] = useState(false);

  // A root beforeLoad is not guaranteed to rerun for every in-app navigation
  // while the root route remains mounted. Recheck active tabs so a newly
  // enabled maintenance window closes existing merchant sessions promptly.
  useEffect(() => {
    let disposed = false;
    const checkMaintenance = async () => {
      if (disposed) return;
      if (window.location.pathname === "/maintenance") {
        setMaintenanceGateReady(true);
        return;
      }
      const params = new URLSearchParams(window.location.search);
      if (window.location.pathname === "/auth" && params.get("maintenance_owner") === "1") {
        setMaintenanceGateReady(true);
        return;
      }
      try {
        const status = await getPlatformMaintenanceStatus();
        if (!status.enabled) {
          setMaintenanceGateReady(true);
          return;
        }
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (data.session && status.allowed) {
          setMaintenanceGateReady(true);
          return;
        }
      } catch {
        // Fail closed if the maintenance status or access check is unavailable.
      }
      if (!disposed) {
        setMaintenanceGateReady(false);
        resetPlatformMaintenanceCache();
        void router.navigate({ to: "/maintenance", replace: true });
      }
    };
    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") void checkMaintenance();
    };
    // The maintenance decision is cached for a minute in platform-maintenance.ts,
    // so asking more often than that only wakes the tab up for an answer it
    // already has. The page also asks on every focus and visibility change,
    // which is when a merchant actually returns to a tab.
    const interval = window.setInterval(checkWhenVisible, 60_000);
    document.addEventListener("visibilitychange", checkWhenVisible);
    window.addEventListener("focus", checkWhenVisible);
    checkWhenVisible();
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", checkWhenVisible);
      window.removeEventListener("focus", checkWhenVisible);
    };
  }, [router]);

  // Keep both Android/Chrome system bars on the app's shared surface. Sampling
  // page content can pick up a card or header tint and color the system bars
  // differently from the page background.
  useEffect(() => {
    let animationFrame = 0;
    let disposed = false;

    const getOpaqueBackground = (start: Element | null): string | null => {
      let current: Element | null = start;
      while (current && current !== document.documentElement) {
        const color = window.getComputedStyle(current).backgroundColor;
        if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") {
          return color;
        }
        current = current.parentElement;
      }
      return null;
    };

    const syncSystemBarTheme = () => {
      if (disposed) return;

      const startupSurface = document.querySelector<HTMLElement>(".nl-startup-overlay");
      const appSurface = document.querySelector<HTMLElement>(".nl-app-background");
      const color = getOpaqueBackground(startupSurface ?? appSurface);

      if (color) {
        let themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
        if (!themeColor) {
          themeColor = document.createElement("meta");
          themeColor.name = "theme-color";
          document.head.appendChild(themeColor);
        }
        // The sampled surface is the light startup colour. In dark mode the page
        // keeps its own dark background instead: painting the light colour onto
        // html/body showed as a pale band at the end of a page and under the
        // overscroll, while the page itself was dark.
        const dark = document.documentElement.classList.contains("dark");
        if (dark) {
          document.documentElement.style.removeProperty("background-color");
          document.body.style.removeProperty("background-color");
        }
        const surface = dark ? window.getComputedStyle(document.body).backgroundColor : color;
        if (themeColor.content !== surface) themeColor.content = surface;
        if (!dark) {
          document.documentElement.style.backgroundColor = color;
          document.body.style.backgroundColor = color;
        }
      }

      // The intro background is animated, so sample it while it is visible.
      if (startupSurface) {
        animationFrame = window.requestAnimationFrame(syncSystemBarTheme);
      } else {
        animationFrame = 0;
      }
    };

    const observer = new MutationObserver((mutations) => {
      const relevantChange = mutations.some((mutation) => {
        if (mutation.type === "childList") return true;
        // Ignore the background styles this effect applies to html/body;
        // observe section-level style changes without creating an observer loop.
        if (
          mutation.type === "attributes" &&
          mutation.attributeName === "style" &&
          (mutation.target === document.documentElement || mutation.target === document.body)
        ) return false;
        return mutation.type === "attributes";
      });
      if (!relevantChange || animationFrame) return;
      // Coalesce bursts of route/content mutations into one style/layout sample per frame.
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = 0;
        syncSystemBarTheme();
      });
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
      childList: true,
      subtree: true,
    });

    syncSystemBarTheme();
    return () => {
      disposed = true;
      observer.disconnect();
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
    };
  }, []);
  // TanStack Router restores scroll for in-app history navigation. This small
  // supplement restores the last position after a browser refresh as well.
  useEffect(() => {
    const storageKey = "nl-scroll-position-v1";
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (navigation?.type !== "reload") return;

    try {
      const saved = sessionStorage.getItem(storageKey);
      if (!saved) return;
      const position = JSON.parse(saved) as { pathname?: string; y?: number };
      if (position.pathname !== window.location.pathname || typeof position.y !== "number" || position.y <= 0) return;

      // Data-backed pages can grow after hydration, so retry briefly while
      // the initial query results are rendered.
      const restore = () => window.scrollTo({ top: position.y, left: 0, behavior: "auto" });
      requestAnimationFrame(restore);
      window.setTimeout(restore, 250);
      window.setTimeout(restore, 800);
      window.setTimeout(restore, 1600);
    } catch {
      // Ignore unavailable or malformed session storage; normal navigation remains usable.
    }
  }, []);

  useEffect(() => {
    const storageKey = "nl-scroll-position-v1";
    let saveTimer: number | undefined;
    const persistPosition = () => {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify({
          pathname: window.location.pathname,
          y: window.scrollY,
        }));
      } catch {
        // Scroll restoration is an enhancement and must never block navigation.
      }
    };
    const savePosition = () => {
      // Session storage is synchronous: throttle writes instead of writing on every animation frame.
      if (saveTimer !== undefined) return;
      saveTimer = window.setTimeout(() => {
        saveTimer = undefined;
        persistPosition();
      }, 250);
    };
    const saveImmediately = () => {
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      saveTimer = undefined;
      persistPosition();
    };

    window.addEventListener("scroll", savePosition, { passive: true });
    window.addEventListener("pagehide", saveImmediately);
    return () => {
      window.removeEventListener("scroll", savePosition);
      window.removeEventListener("pagehide", saveImmediately);
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
    };
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      // Supabase emits PASSWORD_RECOVERY only after a recovery link establishes
      // the recovery flow. Keep a short-lived tab marker for the reset route,
      // which may mount after this root listener receives the event.
      if (event === "PASSWORD_RECOVERY") {
        try { sessionStorage.setItem("nl-password-recovery-authorized-at", String(Date.now())); } catch { /* Storage may be unavailable. */ }
        return;
      }
      if (event === "SIGNED_OUT") {
        try { sessionStorage.removeItem("nl-password-recovery-authorized-at"); } catch { /* Storage may be unavailable. */ }
      }
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      router.invalidate();
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        queryClient.clear();
      } else {
        void queryClient.invalidateQueries();
      }
      if (event === "SIGNED_OUT") {
        resetPlatformMaintenanceCache();
        void clearOfflineCustomerCache();
        clearOfflineAppState();
      }
    });
    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  useEffect(() => {
    type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
    type InstallWindow = Window & { __netLiteInstallPrompt?: InstallPrompt };
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      (window as InstallWindow).__netLiteInstallPrompt = event as InstallPrompt;
      window.dispatchEvent(new Event("netlite:installprompt"));
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const hadController = Boolean(navigator.serviceWorker.controller);
    let disposed = false;
    let registration: ServiceWorkerRegistration | null = null;
    let controllerChangeHandler: (() => void) | null = null;
    let visibilityChangeHandler: (() => void) | null = null;

    const checkForUpdate = () => {
      if (document.visibilityState !== "visible" || !registration) return;
      void registration.update().catch((error) => {
        console.warn("Net Lite service worker update check failed", error);
      });
    };

    void navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    }).then((nextRegistration) => {
      if (disposed) return;
      registration = nextRegistration;

      controllerChangeHandler = () => {
        if (!hadController || hasHandledControllerChange) return;
        hasHandledControllerChange = true;
        if (document.visibilityState === "hidden") {
          window.location.reload();
          return;
        }
        hasPendingControllerReload = true;
      };
      navigator.serviceWorker.addEventListener("controllerchange", controllerChangeHandler);

      // Registration alone may not check a long-lived installed PWA for a
      // changed worker script. Check on startup and whenever the app returns
      // to the foreground so critical fixes are picked up promptly.
      void registration.update().catch((error) => {
        console.warn("Net Lite service worker update check failed", error);
      });
      visibilityChangeHandler = () => {
        if (document.visibilityState === "hidden" && hasPendingControllerReload) {
          hasPendingControllerReload = false;
          window.location.reload();
          return;
        }
        checkForUpdate();
      };
      document.addEventListener("visibilitychange", visibilityChangeHandler);
    }).catch((error) => {
      console.warn("Net Lite service worker registration failed", error);
    });

    return () => {
      disposed = true;
      if (visibilityChangeHandler) {
        document.removeEventListener("visibilitychange", visibilityChangeHandler);
      }
      if (controllerChangeHandler) {
        navigator.serviceWorker.removeEventListener("controllerchange", controllerChangeHandler);
      }
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <DirectionProvider dir="rtl">
        <AppReadyOverlay />
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        {maintenanceGateReady ? <Outlet /> : null}
        <Toaster position="top-center" richColors dir="rtl" />
      </DirectionProvider>
    </QueryClientProvider>
  );
}
