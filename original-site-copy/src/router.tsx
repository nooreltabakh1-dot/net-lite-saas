import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { installChunkReloadGuard } from "./lib/chunk-reload-guard";

function RoutePendingState() {
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 md:px-6 md:py-8" role="status" aria-label="جارٍ فتح القسم">
      <div className="h-8 w-40 animate-pulse rounded-lg bg-muted" />
      <div className="h-4 w-64 max-w-full animate-pulse rounded-full bg-muted" />
      <div className="grid gap-3 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="rounded-2xl border bg-card p-4">
            <div className="h-4 w-2/5 animate-pulse rounded-full bg-muted" />
            <div className="mt-4 space-y-2">
              <div className="h-3 w-3/4 animate-pulse rounded-full bg-muted" />
              <div className="h-3 w-1/2 animate-pulse rounded-full bg-muted" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

installChunkReloadGuard();

export const getRouter = () => {
  // One client per request: a module-level QueryClient leaks cached data between SSR requests.
  // Keep recently viewed sections warm so returning to them does not refetch everything.
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5 * 60_000,
        // Retain inactive section results (including successful empty lists) for 30 minutes.
        // Stale data can still refresh in the background; auth and tenant switches clear the client.
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Warm the next section on deliberate hover/touch intent and reuse its loader briefly.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 30_000,
    // Commit navigation immediately and show pending content for the destination
    // while any route-level work finishes; section data fills in place afterward.
    defaultPendingMs: 100,
    defaultPendingMinMs: 100,
    defaultPendingComponent: RoutePendingState,
  });

  return router;
};
