import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { isPlatformOwner } from "@/lib/platform-access";

export const Route = createFileRoute("/_authenticated/platform")({
  beforeLoad: async () => {
    if (!(await isPlatformOwner())) throw redirect({ to: "/dashboard" });
  },
  component: PlatformLayout,
});

function PlatformLayout() {
  return <Outlet />;
}
