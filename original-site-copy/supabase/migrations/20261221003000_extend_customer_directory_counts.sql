-- Extend the existing customer-directory aggregate instead of creating a parallel count RPC.
-- Keep SECURITY INVOKER and the same explicit tenant guard used by the original function.
CREATE OR REPLACE FUNCTION public.customer_directory_counts(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE result jsonb;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'active', count(*) FILTER (WHERE c.status = 'active'),
    'renewal_1', count(DISTINCT c.id) FILTER (WHERE c.status = 'active' AND EXISTS (
      SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=1
    )),
    'renewal_15', count(DISTINCT c.id) FILTER (WHERE c.status = 'active' AND EXISTS (
      SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=15
    )),
    'vip', count(*) FILTER (WHERE c.status = 'active' AND c.is_vip)
  ) INTO result
  FROM public.customers c
  WHERE c.tenant_id = p_tenant_id AND c.status = 'active';

  RETURN result || jsonb_build_object(
    'renewal_subscriptions_1', (
      SELECT count(*)
      FROM public.subscriptions s
      JOIN public.customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
      WHERE s.tenant_id = p_tenant_id AND s.status = 'active' AND s.renewal_day = 1
        AND c.status <> 'archived'
    ),
    'renewal_subscriptions_15', (
      SELECT count(*)
      FROM public.subscriptions s
      JOIN public.customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
      WHERE s.tenant_id = p_tenant_id AND s.status = 'active' AND s.renewal_day = 15
        AND c.status <> 'archived'
    ),
    'package_subscribers', coalesce((
      SELECT jsonb_object_agg(package_id::text, subscriber_count)
      FROM (
        SELECT s.package_id, count(*) AS subscriber_count
        FROM public.subscriptions s
        JOIN public.customers c ON c.tenant_id = s.tenant_id AND c.id = s.customer_id
        WHERE s.tenant_id = p_tenant_id
          AND c.status IN ('active', 'reserved')
          AND s.status = 'active'
          AND s.package_id IS NOT NULL
        GROUP BY s.package_id
      ) package_counts
    ), '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.customer_directory_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_directory_counts(uuid) TO authenticated;
