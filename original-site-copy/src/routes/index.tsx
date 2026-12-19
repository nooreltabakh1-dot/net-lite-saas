import { createFileRoute, redirect } from "@tanstack/react-router";
import { getPlatformMaintenanceStatus } from "@/lib/platform-maintenance";

export const Route = createFileRoute("/")({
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
    try {
      const maintenance = await getPlatformMaintenanceStatus();
      throw redirect({ to: maintenance.enabled ? "/maintenance" : "/dashboard" });
    } catch (error) {
      if (error && typeof error === "object" && "to" in error) throw error;
      // If the platform status cannot be verified, never render merchant data.
      throw redirect({ to: "/maintenance" });
    }
  },
});
