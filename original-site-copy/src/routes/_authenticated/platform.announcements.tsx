import { createFileRoute, redirect } from "@tanstack/react-router";
import { isPlatformOwner } from "@/lib/platform-access";

export const Route = createFileRoute("/_authenticated/platform/announcements")({
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
    throw redirect({ to: "/settings" });
  },
});
