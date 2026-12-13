-- Allow the authenticated platform owner to read customer rows across merchant tenants.
-- The platform dashboard applies the canonical owner/test tenant exclusions in its queries.
CREATE POLICY "Platform owner reads merchant customers"
ON public.customers
FOR SELECT
TO authenticated
USING ((SELECT public.is_owner()));
