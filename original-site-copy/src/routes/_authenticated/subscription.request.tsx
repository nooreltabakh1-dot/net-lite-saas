import { createFileRoute } from "@tanstack/react-router";
import { MerchantPlatformSubscription } from "./subscription";

export const Route = createFileRoute("/_authenticated/subscription/request")({
  head: () => ({ meta: [{ title: "طلب الاشتراك | Net Lite" }] }),
  component: MerchantPlatformSubscription,
});
