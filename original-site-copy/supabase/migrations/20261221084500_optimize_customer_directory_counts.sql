-- Collapse customer directory counts to one customer scan and one active-subscription scan.
CREATE OR REPLACE FUNCTION public.customer_directory_counts(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_customer_counts jsonb;
  v_subscription_counts jsonb;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;

  -- Customer-level metrics are calculated from one tenant-scoped customer pass.
  SELECT jsonb_build_object(
    'active', count(*) FILTER (WHERE c.status = 'active'),
    'vip', count(*) FILTER (WHERE c.status = 'active' AND c.is_vip)
  )
  INTO v_customer_counts
  FROM public.customers c
  WHERE c.tenant_id = p_tenant_id;

  -- MATERIALIZED ensures the active subscriptions and their customer statuses
  -- are read/joined once; both aggregates below consume this in-memory result.
  WITH active_subscription_rows AS MATERIALIZED (
    SELECT s.customer_id, s.renewal_day, s.package_id, c.status AS customer_status
    FROM public.subscriptions s
    JOIN public.customers c
      ON c.tenant_id = s.tenant_id
     AND c.id = s.customer_id
    WHERE s.tenant_id = p_tenant_id
      AND s.status = 'active'
  ),
  subscription_totals AS (
    SELECT
      count(DISTINCT customer_id) FILTER (
        WHERE customer_status = 'active' AND renewal_day = 1
      ) AS renewal_1,
      count(DISTINCT customer_id) FILTER (
        WHERE customer_status = 'active' AND renewal_day = 15
      ) AS renewal_15,
      count(*) FILTER (
        WHERE customer_status <> 'archived' AND renewal_day = 1
      ) AS renewal_subscriptions_1,
      count(*) FILTER (
        WHERE customer_status <> 'archived' AND renewal_day = 15
      ) AS renewal_subscriptions_15
    FROM active_subscription_rows
  ),
  package_counts AS (
    SELECT package_id, count(*) AS subscriber_count
    FROM active_subscription_rows
    WHERE customer_status IN ('active', 'reserved')
      AND package_id IS NOT NULL
    GROUP BY package_id
  ),
  package_totals AS (
    SELECT coalesce(
      jsonb_object_agg(package_id::text, subscriber_count),
      '{}'::jsonb
    ) AS package_subscribers
    FROM package_counts
  )
  SELECT jsonb_build_object(
    'renewal_1', st.renewal_1,
    'renewal_15', st.renewal_15,
    'renewal_subscriptions_1', st.renewal_subscriptions_1,
    'renewal_subscriptions_15', st.renewal_subscriptions_15,
    'package_subscribers', pt.package_subscribers
  )
  INTO v_subscription_counts
  FROM subscription_totals st
  CROSS JOIN package_totals pt;

  RETURN v_customer_counts || v_subscription_counts;
END;
$$;

REVOKE ALL ON FUNCTION public.customer_directory_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_directory_counts(uuid) TO authenticated;

-- Cover the active-subscription aggregate and customer status join.
CREATE INDEX IF NOT EXISTS subscriptions_active_directory_counts_idx
  ON public.subscriptions (tenant_id, customer_id, renewal_day, package_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS customers_tenant_status_directory_counts_idx
  ON public.customers (tenant_id, status);
