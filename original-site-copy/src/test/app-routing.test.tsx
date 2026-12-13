import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

function makeRouter() {
  return createRouter({ routeTree, context: { queryClient: new QueryClient() } });
}

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = makeRouter();

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });

  it("registers the platform merchant profile route under the authenticated app", () => {
    const router = makeRouter();
    const tenantId = "11111111-1111-4111-8111-111111111111";

    const matches = router.matchRoutes(`/platform/tenants/${tenantId}`);

    expect(matches.at(-1)?.routeId).toBe("/_authenticated/platform/tenants/$tenantId");
  });

  it("builds the merchant profile href with the selected tenant id", () => {
    const router = makeRouter();
    const tenantId = "11111111-1111-4111-8111-111111111111";

    const location = router.buildLocation({
      to: "/platform/tenants/$tenantId",
      params: { tenantId },
    });

    expect(location.pathname).toBe(`/platform/tenants/${tenantId}`);
  });
});
