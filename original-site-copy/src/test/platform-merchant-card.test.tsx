import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { PlatformMerchantCard } from "@/components/app/platform-merchant-card";

const merchantId = "11111111-1111-4111-8111-111111111111";

const merchant = {
  id: merchantId,
  business_name: "متجر تجريبي",
  slug: "test-shop",
  online: false,
  subscription_state: "unsubscribed" as const,
  status: "active",
  created_at: "2026-12-01T00:00:00.000Z",
  last_seen_at: null,
  customer_count: 0,
  subscription: null,
};

describe("Platform merchant card interaction", () => {
  it("renders a real link and opens the selected merchant profile when tapped", async () => {
    const rootRoute = createRootRoute({ component: () => <Outlet /> });
    const directoryRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => <PlatformMerchantCard merchant={merchant} />,
    });
    const profileRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "platform/tenants/$tenantId",
      component: () => <div>تم فتح ملف التاجر التجريبي</div>,
    });
    const routeTree = rootRoute.addChildren([directoryRoute, profileRoute]);
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });

    render(<RouterProvider router={router} />);

    const cardLink = await screen.findByRole("link", { name: "فتح ملف متجر تجريبي" });
    expect(cardLink).toHaveAttribute("href", `/platform/tenants/${merchantId}`);

    fireEvent.click(cardLink);

    await waitFor(() => {
      expect(screen.getByText("تم فتح ملف التاجر التجريبي")).toBeInTheDocument();
    });
    expect(router.state.location.pathname).toBe(`/platform/tenants/${merchantId}`);
  });
});
