-- Keep the owner-specific subscription-request guard while evaluating auth
-- and tenant context once per statement for authenticated RLS checks.
ALTER POLICY "tenant admins create own subscription requests"
ON public.platform_subscription_requests
WITH CHECK (
  NOT (SELECT public.is_owner())
  AND tenant_id = (SELECT public.current_tenant_id())
  AND requested_by = (SELECT auth.uid())
  AND (SELECT public.is_tenant_admin())
  AND status = 'pending'::text
);
