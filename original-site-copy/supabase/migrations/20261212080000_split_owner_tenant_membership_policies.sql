-- Keep the platform owner's full membership-management access without
-- overlapping the existing SELECT policy for authenticated users.
DROP POLICY IF EXISTS "platform owner manages tenant memberships"
  ON public.tenant_memberships;

CREATE POLICY "platform owner inserts tenant memberships"
ON public.tenant_memberships
FOR INSERT TO authenticated
WITH CHECK ((SELECT public.is_owner()));

CREATE POLICY "platform owner updates tenant memberships"
ON public.tenant_memberships
FOR UPDATE TO authenticated
USING ((SELECT public.is_owner()))
WITH CHECK ((SELECT public.is_owner()));

CREATE POLICY "platform owner deletes tenant memberships"
ON public.tenant_memberships
FOR DELETE TO authenticated
USING ((SELECT public.is_owner()));
