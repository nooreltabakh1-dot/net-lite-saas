import { createFileRoute, redirect } from "@tanstack/react-router";
import { isPlatformOwner } from "@/lib/platform-access";
import { MerchantPlatformSubscription } from "./subscription";

export const Route = createFileRoute("/_authenticated/subscription/request")({
  beforeLoad: async () => {
    if (await isPlatformOwner()) throw redirect({ to: "/platform" });
  },
  head: () => ({ meta: [{ title: "طلب الاشتراك | Net Lite" }] }),
  component: MerchantPlatformSubscription,
});
