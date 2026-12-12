-- The platform owner is not a merchant tenant and must not be able to
-- suspend, rename, or otherwise mutate its own legacy tenant row through
-- direct PostgREST requests. The browser may update only the merchant status.
--
-- Keep service_role grants intact for trusted Edge Functions. Authenticated
-- users retain tenant visibility through the existing SELECT RLS policy.
REVOKE ALL PRIVILEGES ON TABLE public.tenants
  FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.tenants TO authenticated;
GRANT UPDATE (status) ON TABLE public.tenants TO authenticated;

-- RLS must independently prevent the owner tenant from being changed even
-- when a caller bypasses the platform UI. Fail closed if the owner tenant
-- cannot be resolved.
DROP POLICY IF EXISTS "platform owner updates tenant status"
  ON public.tenants;

CREATE POLICY "platform owner updates tenant status"
ON public.tenants
FOR UPDATE
TO authenticated
USING (
  (SELECT public.is_owner())
  AND (SELECT public.platform_owner_tenant_id()) IS NOT NULL
  AND id <> (SELECT public.platform_owner_tenant_id())
)
WITH CHECK (
  (SELECT public.is_owner())
  AND (SELECT public.platform_owner_tenant_id()) IS NOT NULL
  AND id <> (SELECT public.platform_owner_tenant_id())
);
