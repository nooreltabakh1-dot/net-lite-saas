import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { DirectionProvider } from "@radix-ui/react-direction";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { clearOfflineCustomerCache } from "../lib/offline-customer-cache";
import { clearOfflineAppState } from "../lib/offline-app-state";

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
  head: () => ({
    // Replace these placeholders with the app's name and description when first building the app.
    // Each content route, / included, must still set its own head(). Never add og:image or
    // twitter:image here: every page without its own would inherit the root's preview image.
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Net Lite – نت لايت | إدارة العملاء والاشتراكات" },
      { name: "description", content: "لوحة تحكم Net Lite لإدارة العملاء والباقات والتجديدات والفواتير والمديونيات." },
      { name: "theme-color", content: "#111111" },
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
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/icons/apple-touch-icon.png" },
      { rel: "icon", href: "/icons/icon-192.png", type: "image/png", sizes: "192x192" },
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
  const [bootVisible, setBootVisible] = useState(true);

  // Keep a lightweight, server-rendered startup screen visible while the
  // installed PWA downloads its client bundle and restores the saved session.
  // AuthenticatedApp/AppShell dismiss it only after account checks complete.
  useEffect(() => {
    const hideBootScreen = () => setBootVisible(false);
    window.addEventListener("net-lite-app-ready", hideBootScreen);
    return () => window.removeEventListener("net-lite-app-ready", hideBootScreen);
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
    let frame = 0;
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
      // Coalesce frequent scroll events into at most one storage write per frame.
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        persistPosition();
      });
    };
    const saveImmediately = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      persistPosition();
    };

    window.addEventListener("scroll", savePosition, { passive: true });
    window.addEventListener("pagehide", saveImmediately);
    return () => {
      window.removeEventListener("scroll", savePosition);
      window.removeEventListener("pagehide", saveImmediately);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      router.invalidate();
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        queryClient.clear();
      } else {
        void queryClient.invalidateQueries();
      }
      if (event === "SIGNED_OUT") {
        void clearOfflineCustomerCache();
        clearOfflineAppState();
        navigator.serviceWorker?.controller?.postMessage({ type: "NET_LITE_CLEAR_APP_SHELL" });
      }
    });
    return () => data.subscription.unsubscribe();
  }, [router, queryClient]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    let disposed = false;
    let registration: ServiceWorkerRegistration | null = null;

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

      // Registration alone may not check a long-lived installed PWA for a
      // changed worker script. Check on startup and whenever the app returns
      // to the foreground so critical fixes are picked up promptly.
      void registration.update().catch((error) => {
        console.warn("Net Lite service worker update check failed", error);
      });
      document.addEventListener("visibilitychange", checkForUpdate);
    }).catch((error) => {
      console.warn("Net Lite service worker registration failed", error);
    });

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", checkForUpdate);
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <DirectionProvider dir="rtl">
        {bootVisible && (
          <div
            role="status"
            aria-live="polite"
            aria-label="جارٍ تشغيل Net Lite"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 9999,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 14,
              background: "var(--background, #fff)",
              color: "var(--foreground, #171717)",
            }}
          >
            <div style={{ width: 38, height: 38, border: "3px solid currentColor", borderTopColor: "transparent", borderRadius: "50%" }} />
            <strong style={{ fontSize: 18 }}>Net Lite – نت لايت</strong>
            <span style={{ fontSize: 13, opacity: 0.7 }}>جارٍ تجهيز حسابك بأمان...</span>
          </div>
        )}
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <Toaster position="top-center" richColors dir="rtl" />
      </DirectionProvider>
    </QueryClientProvider>
  );
}
