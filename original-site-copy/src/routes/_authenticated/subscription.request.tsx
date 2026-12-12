import { createFileRoute, redirect } from "@tanstack/react-router";
import { MerchantPlatformSubscription } from "./subscription";

export const Route = createFileRoute("/_authenticated/subscription/request")({
  beforeLoad: async () => {
    const { isPlatformOwner } = await import("@/lib/platform-access");
    if (await isPlatformOwner()) throw redirect({ to: "/platform" });
  },
  head: () => ({ meta: [{ title: "طلب الاشتراك | Net Lite" }] }),
  component: MerchantPlatformSubscription,
});
