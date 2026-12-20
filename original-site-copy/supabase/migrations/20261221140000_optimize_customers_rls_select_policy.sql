-- Keep tenant CRUD isolated while combining the two SELECT paths into one
-- permissive policy. Platform owners retain read-only access to merchant rows.
DROP POLICY IF EXISTS "Platform owner reads merchant customers" ON public.customers;
DROP POLICY IF EXISTS "tenant members manage customers" ON public.customers;

CREATE POLICY "customers_select_tenant_or_platform_owner"
ON public.customers
AS PERMISSIVE
FOR SELECT
TO authenticated
USING (
  (SELECT public.is_owner())
  OR tenant_id = (SELECT public.current_tenant_id())
);

CREATE POLICY "tenant members insert customers"
ON public.customers
AS PERMISSIVE
FOR INSERT
TO authenticated
WITH CHECK (tenant_id = (SELECT public.current_tenant_id()));

CREATE POLICY "tenant members update customers"
ON public.customers
AS PERMISSIVE
FOR UPDATE
TO authenticated
USING (tenant_id = (SELECT public.current_tenant_id()))
WITH CHECK (tenant_id = (SELECT public.current_tenant_id()));

CREATE POLICY "tenant members delete customers"
ON public.customers
AS PERMISSIVE
FOR DELETE
TO authenticated
USING (tenant_id = (SELECT public.current_tenant_id()));
