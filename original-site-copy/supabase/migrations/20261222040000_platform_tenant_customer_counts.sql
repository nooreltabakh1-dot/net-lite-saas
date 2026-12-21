-- One owner-only query returns the non-archived customer count per tenant.
-- The owner merchant screens used to page every customer row through the Data API (1000 rows at a
-- time, every 60s) and to fire one exact count per tenant, so the directory cost grew with the
-- number of customers rather than the number of merchants. The count now comes from a single
-- aggregate, and the owner check lives inside the function.

CREATE OR REPLACE FUNCTION public.platform_tenant_customer_counts()
RETURNS TABLE(tenant_id uuid, customer_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'Owner only' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT c.tenant_id, count(*)::bigint
  FROM public.customers c
  WHERE c.status IS DISTINCT FROM 'archived'
  GROUP BY c.tenant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_tenant_customer_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_tenant_customer_counts() TO authenticated;
