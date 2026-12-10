-- Allow only the platform owner to update tenant records.
-- Tenant suspension is enforced by current_tenant_id() and is_tenant_admin(),
-- which already require tenants.status = 'active'.
DROP POLICY IF EXISTS "platform owner updates tenant status" ON public.tenants;
CREATE POLICY "platform owner updates tenant status"
ON public.tenants
FOR UPDATE
TO authenticated
USING (public.is_owner())
WITH CHECK (public.is_owner());
