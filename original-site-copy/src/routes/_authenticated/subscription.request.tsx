import { createFileRoute, redirect } from "@tanstack/react-router";
import { isPlatformOwner } from "@/lib/platform-access";
import { SubscriptionPaymentRequest } from "@/components/app/subscription-payment-v2";

export const Route = createFileRoute("/_authenticated/subscription/request")({
  beforeLoad: async () => {
    if (await isPlatformOwner()) throw redirect({ to: "/platform" });
  },
  head: () => ({ meta: [{ title: "إتمام الدفع | Net Lite" }] }),
  component: SubscriptionPaymentRequest,
});
