import { createFileRoute, redirect } from "@tanstack/react-router";
import { getPlatformMaintenanceStatus, isPlatformMaintenanceAccessAllowed } from "@/lib/platform-maintenance";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Net Lite – نت لايت" },
      { name: "description", content: "إدارة عملاء واشتراكات وفواتير Net Lite." },
      { property: "og:title", content: "Net Lite – نت لايت" },
      { property: "og:description", content: "إدارة عملاء واشتراكات وفواتير Net Lite." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: async () => {
    let maintenance;
    try {
      maintenance = await getPlatformMaintenanceStatus();
    } catch {
      // If the platform status cannot be verified, never render merchant data.
      throw redirect({ to: "/maintenance" });
    }
    if (maintenance.enabled) {
      let accessAllowed = false;
      try {
        accessAllowed = await isPlatformMaintenanceAccessAllowed();
      } catch {
        accessAllowed = false;
      }
      throw redirect({ to: accessAllowed ? "/dashboard" : "/maintenance" });
    }
    throw redirect({ to: "/dashboard" });
  },
});
