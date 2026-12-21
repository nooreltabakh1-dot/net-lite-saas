-- Move the renewal-lines search down to the base tables.
--
-- The name branch filtered a CTE column (all_lines.customer_name), so customers_name_trgm_idx from
-- 20261222030000 could never serve it. The search OR now runs inside all_lines against the
-- customers and subscriptions columns, where the index can be used, and filtered_lines keeps only
-- the invoice filter it applies on top. The day totals used to be computed from all_lines, which
-- ignored the search box; they keep that meaning through their own unsearched aggregate.
-- The predicate set, the keyset, the sort order and the returned object are unchanged.
--
-- Depends on public.nl_escape_like from 20261222030000_customer_name_trgm_search.sql.

CREATE OR REPLACE FUNCTION public.renewal_lines_page(
  p_tenant_id uuid,
  p_renewal_day integer,
  p_billing_period date,
  p_page_size integer DEFAULT 40,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_customer_id uuid DEFAULT NULL,
  p_cursor_subscription_created_at timestamptz DEFAULT NULL,
  p_cursor_subscription_id uuid DEFAULT NULL,
  p_search_text text DEFAULT NULL,
  p_invoice_filter text DEFAULT 'all'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_q text;
  v_filtered_count bigint;
  v_rows jsonb;
  v_has_more boolean;
  v_totals jsonb;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_page_size < 1 OR p_page_size > 100 THEN
    RAISE EXCEPTION 'Invalid page size';
  END IF;

  v_q := translate(lower(btrim(coalesce(p_search_text, ''))),
    '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهي');

  WITH period_invoices AS (
    SELECT DISTINCT ON (i.subscription_id)
      i.id, i.subscription_id, i.status, i.due_date, i.payment_deadline_at
    FROM public.invoices i
    WHERE i.tenant_id = p_tenant_id
      AND i.billing_period = p_billing_period
    ORDER BY i.subscription_id, i.id DESC
  ),
  all_lines AS (
    SELECT
      c.id AS customer_id,
      c.name AS customer_name,
      c.is_vip,
      c.status AS customer_status,
      c.created_at AS customer_created_at,
      c.whatsapp_number,
      c.renewal_number,
      s.id AS subscription_id,
      s.created_at AS subscription_created_at,
      s.activation_number,
      s.family_number,
      s.label,
      s.package_name,
      s.package_type,
      s.size_gb,
      s.price,
      i.id AS invoice_id,
      i.status AS invoice_status,
      i.due_date AS invoice_due_date,
      i.payment_deadline_at AS invoice_payment_deadline_at
    FROM public.customers c
    JOIN public.subscriptions s
      ON s.tenant_id = c.tenant_id AND s.customer_id = c.id
    LEFT JOIN period_invoices i ON i.subscription_id = s.id
    WHERE c.tenant_id = p_tenant_id
      AND c.status IN ('active', 'reserved')
      AND s.status = 'active'
      AND s.renewal_day = p_renewal_day
      -- The search runs here, against the base columns, so the name branch is an expression the
      -- planner can serve from customers_name_trgm_idx. all_lines is materialized (the totals read
      -- it too), so a predicate placed above it could never reach the customers scan.
      AND (
        v_q = '' OR
        public.nl_normalize_query(c.name) LIKE '%' || public.nl_escape_like(v_q) || '%' OR
        strpos(coalesce(s.activation_number, ''), v_q) > 0 OR
        strpos(coalesce(s.family_number, ''), v_q) > 0 OR
        strpos(coalesce(c.whatsapp_number, ''), v_q) > 0 OR
        strpos(coalesce(c.renewal_number, ''), v_q) > 0
      )
  ),
  -- The day totals ignore the search box, exactly as before, so they keep their own unsearched
  -- aggregate instead of reading the filtered set.
  day_totals AS (
    SELECT
      count(*)::bigint AS lines,
      coalesce(sum(s.price), 0) AS expected,
      count(i.id)::bigint AS issued,
      count(*) FILTER (WHERE i.status = 'paid')::bigint AS paid
    FROM public.customers c
    JOIN public.subscriptions s
      ON s.tenant_id = c.tenant_id AND s.customer_id = c.id
    LEFT JOIN period_invoices i ON i.subscription_id = s.id
    WHERE c.tenant_id = p_tenant_id
      AND c.status IN ('active', 'reserved')
      AND s.status = 'active'
      AND s.renewal_day = p_renewal_day
  ),
  filtered_lines AS (
    SELECT *
    FROM all_lines l
    WHERE CASE p_invoice_filter
      WHEN 'none' THEN l.invoice_id IS NULL
      WHEN 'pending' THEN l.invoice_status = 'pending'
      WHEN 'paid' THEN l.invoice_status = 'paid'
      ELSE true
    END
  ),
  page_candidates AS (
    SELECT *
    FROM filtered_lines l
    WHERE p_cursor_created_at IS NULL
      OR p_cursor_customer_id IS NULL
      OR (l.customer_created_at, l.customer_id, l.subscription_created_at, l.subscription_id)
        < (p_cursor_created_at, p_cursor_customer_id, p_cursor_subscription_created_at, p_cursor_subscription_id)
    ORDER BY customer_created_at DESC, customer_id DESC, subscription_created_at DESC, subscription_id DESC
    LIMIT p_page_size + 1
  ),
  page_rows AS (
    SELECT *
    FROM page_candidates
    ORDER BY customer_created_at DESC, customer_id DESC, subscription_created_at DESC, subscription_id DESC
    LIMIT p_page_size
  )
  SELECT
    (SELECT count(*) FROM filtered_lines),
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'subscription_id', p.subscription_id,
        'customer_id', p.customer_id,
        'customer_name', p.customer_name,
        'is_vip', p.is_vip,
        'customer_status', p.customer_status,
        'label', p.label,
        'package_name', p.package_name,
        'package_type', p.package_type,
        'size_gb', p.size_gb,
        'price', p.price,
        'invoice_id', p.invoice_id,
        'invoice_status', p.invoice_status,
        'invoice_due_date', p.invoice_due_date,
        'invoice_payment_deadline_at', p.invoice_payment_deadline_at,
        'customer_created_at', p.customer_created_at,
        'subscription_created_at', p.subscription_created_at
      ) ORDER BY p.customer_created_at DESC, p.customer_id DESC, p.subscription_created_at DESC, p.subscription_id DESC)
      FROM page_rows p
    ), '[]'::jsonb),
    (SELECT count(*) > p_page_size FROM page_candidates),
    (SELECT jsonb_build_object(
      'lines', t.lines,
      'expected', t.expected,
      'issued', t.issued,
      'paid', t.paid
    ) FROM day_totals t)
  INTO v_filtered_count, v_rows, v_has_more, v_totals;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'has_more', v_has_more,
    'filtered_count', v_filtered_count,
    'totals', v_totals
  );
END;
$$;

REVOKE ALL ON FUNCTION public.renewal_lines_page(uuid, integer, date, integer, timestamptz, uuid, timestamptz, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.renewal_lines_page(uuid, integer, date, integer, timestamptz, uuid, timestamptz, uuid, text, text) TO authenticated;
