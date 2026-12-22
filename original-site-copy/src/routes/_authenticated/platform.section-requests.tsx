import { createFileRoute, redirect } from "@tanstack/react-router";

// Section-add requests now live inside the join-requests list; keep old links working.
export const Route = createFileRoute("/_authenticated/platform/section-requests")({
  beforeLoad: () => { throw redirect({ to: "/platform/applications" }); },
});
