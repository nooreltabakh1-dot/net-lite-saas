-- Real server-side pagination for active customers and reserved bookings.
-- SECURITY INVOKER preserves the caller's RLS policies; tenant_id is additionally
-- pinned to the currently selected tenant/activity to prevent cross-tenant reads.

CREATE OR REPLACE FUNCTION public.merchant_customer_page(
  p_status text,
  p_page integer DEFAULT 0,
  p_page_size integer DEFAULT 30,
  p_renewal_day integer DEFAULT NULL,
  p_vip boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result jsonb;
  v_total bigint;
BEGIN
  IF p_status NOT IN ('active', 'reserved') THEN
    RAISE EXCEPTION 'Unsupported customer status';
  END IF;
  IF p_page < 0 OR p_page_size < 1 OR p_page_size > 100 THEN
    RAISE EXCEPTION 'Invalid pagination arguments';
  END IF;
  IF p_renewal_day IS NOT NULL AND p_renewal_day NOT IN (1, 15) THEN
    RAISE EXCEPTION 'Invalid renewal day';
  END IF;

  WITH eligible AS MATERIALIZED (
    SELECT c.*
    FROM public.customers c
    WHERE c.tenant_id = public.current_tenant_id()
      AND c.status = p_status
      AND (p_vip IS NULL OR c.is_vip = p_vip)
      AND (
        p_renewal_day IS NULL OR EXISTS (
          SELECT 1
          FROM public.subscriptions s
          WHERE s.tenant_id = c.tenant_id
            AND s.customer_id = c.id
            AND s.status = 'active'
            AND s.renewal_day = p_renewal_day
        )
      )
  ),
  page_rows AS (
    SELECT
      e.*,
      COALESCE((
        SELECT jsonb_agg(to_jsonb(s))
        FROM public.subscriptions s
        WHERE s.tenant_id = e.tenant_id
          AND s.customer_id = e.id
      ), '[]'::jsonb) AS subscription_rows
    FROM eligible e
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT p_page_size
    OFFSET p_page * p_page_size
  )
  SELECT
    (SELECT count(*) FROM eligible),
    COALESCE(jsonb_agg(
      (to_jsonb(page_rows) - 'tenant_id' - 'subscription_rows')
      || jsonb_build_object('subscriptions', subscription_rows)
      ORDER BY created_at DESC, id DESC
    ), '[]'::jsonb)
  INTO v_total, v_result
  FROM page_rows;

  RETURN jsonb_build_object('rows', v_result, 'total_count', v_total);
END;
$$;

CREATE OR REPLACE FUNCTION public.merchant_customer_list_counts(p_status text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF p_status NOT IN ('active', 'reserved') THEN
    RAISE EXCEPTION 'Unsupported customer status';
  END IF;

  SELECT jsonb_build_object(
    'total', count(*),
    'day_1', count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM public.subscriptions s
      WHERE s.tenant_id = c.tenant_id AND s.customer_id = c.id
        AND s.status = 'active' AND s.renewal_day = 1
    )),
    'day_15', count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM public.subscriptions s
      WHERE s.tenant_id = c.tenant_id AND s.customer_id = c.id
        AND s.status = 'active' AND s.renewal_day = 15
    )),
    'vip', count(*) FILTER (WHERE c.is_vip)
  )
  INTO v_result
  FROM public.customers c
  WHERE c.tenant_id = public.current_tenant_id()
    AND c.status = p_status;

  RETURN COALESCE(v_result, '{"total":0,"day_1":0,"day_15":0,"vip":0}'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.merchant_customer_page(text, integer, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merchant_customer_page(text, integer, integer, integer, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.merchant_customer_list_counts(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merchant_customer_list_counts(text) TO authenticated;
