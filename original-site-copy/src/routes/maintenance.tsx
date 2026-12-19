import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Logo } from "@/components/app/logo";
import { markAppReady } from "@/lib/app-ready";
import {
  DEFAULT_PLATFORM_MAINTENANCE_MESSAGE,
  getPlatformMaintenanceStatus,
  isPlatformMaintenanceAccessAllowed,
} from "@/lib/platform-maintenance";

export const Route = createFileRoute("/maintenance")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "الموقع تحت التحديث | Net Lite" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: MaintenancePage,
});

function MaintenancePage() {
  const navigate = useNavigate();
  const [message, setMessage] = useState(DEFAULT_PLATFORM_MAINTENANCE_MESSAGE);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    void getPlatformMaintenanceStatus()
      .then(async (status) => {
        if (!active) return;
        if (!status.enabled) {
          navigate({ to: "/", replace: true });
          return;
        }
        try {
          if (await isPlatformMaintenanceAccessAllowed()) {
            navigate({ to: "/dashboard", replace: true });
            return;
          }
        } catch {
          // Unverified sessions remain on the maintenance screen.
        }
        setMessage(status.message);
      })
      .catch(() => {
        // Keep the standalone maintenance screen visible if the status service
        // is temporarily unavailable; never reveal the merchant application.
        setMessage(DEFAULT_PLATFORM_MAINTENANCE_MESSAGE);
      })
      .finally(() => {
        if (active) {
          setChecking(false);
          markAppReady();
        }
      });

    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <main
      className="flex min-h-dvh items-center justify-center bg-background px-5 py-10 text-foreground"
      dir="rtl"
    >
      <section className="w-full max-w-xl text-center">
        <div className="mb-8 flex justify-center">
          <Logo size="lg" />
        </div>
        <div className="rounded-3xl border border-border bg-card px-6 py-10 shadow-sm sm:px-10">
          <div className="mx-auto mb-6 flex size-16 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <svg viewBox="0 0 24 24" className="size-8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v3" />
              <path d="M12 18v3" />
              <path d="m4.8 4.8 2.1 2.1" />
              <path d="m17.1 17.1 2.1 2.1" />
              <path d="M3 12h3" />
              <path d="M18 12h3" />
              <path d="m4.8 19.2 2.1-2.1" />
              <path d="m17.1 6.9 2.1-2.1" />
              <circle cx="12" cy="12" r="4" />
            </svg>
          </div>
          <h1 className="text-2xl font-bold sm:text-3xl">الموقع تحت التحديث</h1>
          <p className="mx-auto mt-4 max-w-md text-sm leading-8 text-muted-foreground">
            {message}
          </p>
          {checking && (
            <p className="mt-5 text-xs text-muted-foreground">جارٍ التحقق من حالة الموقع...</p>
          )}
          <div className="mt-7">
            <Link to="/auth" search={{ maintenance_owner: "1" }} className="text-xs text-muted-foreground underline underline-offset-4">
              دخول مالك المنصة
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
