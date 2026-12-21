-- Build the debts page in two stages instead of building a JSON object for every pending invoice
-- of every customer in the tenant.
--
-- Stage 1 aggregates one row per customer (total, overdue flag, last send, and the activation
-- numbers the search needs) and applies the tab, the search and the keyset there. Stage 2 joins
-- invoices and subscriptions only for the customer ids that survived onto the page, so the JSON
-- payload is built for at most p_page_size customers.
--
-- The signature, the returned object and the sort order (overdue DESC, total DESC, customer_id
-- ASC) are unchanged, so an existing keyset cursor stays valid.

CREATE OR REPLACE FUNCTION public.debts_page(
  p_tenant_id uuid,
  p_tab text DEFAULT 'all',
  p_search_text text DEFAULT NULL,
  p_page_size int DEFAULT 40,
  p_cursor_overdue boolean DEFAULT NULL,
  p_cursor_total numeric DEFAULT NULL,
  p_cursor_customer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_q text := public.nl_normalize_query(p_search_text);
  v_counts jsonb;
  v_total_debt numeric;
  v_rows jsonb;
  v_has_more boolean;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_page_size < 1 OR p_page_size > 100 THEN
    RAISE EXCEPTION 'Invalid page size';
  END IF;
  IF p_tab NOT IN ('all', 'overdue', 'not_sent', 'sent') THEN
    RAISE EXCEPTION 'Invalid debts tab';
  END IF;
  IF (p_cursor_overdue IS NULL) <> (p_cursor_total IS NULL)
     OR (p_cursor_total IS NULL) <> (p_cursor_customer_id IS NULL) THEN
    RAISE EXCEPTION 'Incomplete debts cursor';
  END IF;

  WITH pending AS (
    -- One narrow row per pending invoice: only what the per-customer aggregate and the search need.
    SELECT
      i.customer_id,
      i.amount,
      i.payment_request_sent_at,
      s.activation_number,
      public.nl_invoice_deadline(
        i.payment_deadline_at,
        i.billing_period,
        s.renewal_day,
        i.due_date
      ) AS deadline_at,
      c.name,
      c.whatsapp_number,
      c.renewal_number,
      c.is_vip
    FROM public.invoices i
    JOIN public.customers c
      ON c.id = i.customer_id
     AND c.tenant_id = i.tenant_id
    LEFT JOIN public.subscriptions s
      ON s.id = i.subscription_id
     AND s.tenant_id = i.tenant_id
    WHERE i.tenant_id = p_tenant_id
      AND i.status = 'pending'
      AND c.status IS DISTINCT FROM 'archived'
  ),
  grouped AS (
    SELECT
      p.customer_id,
      max(p.name) AS name,
      coalesce(nullif(max(p.whatsapp_number), ''), max(p.renewal_number), '') AS phone,
      bool_or(coalesce(p.is_vip, false)) AS is_vip,
      sum(p.amount)::numeric AS total,
      bool_or(now() > p.deadline_at) AS overdue,
      max(p.payment_request_sent_at) AS last_sent,
      array_remove(array_agg(DISTINCT p.activation_number), NULL) AS activation_numbers
    FROM pending p
    GROUP BY p.customer_id
  ),
  counts AS (
    SELECT
      count(*)::bigint AS all_count,
      count(*) FILTER (WHERE g.overdue)::bigint AS overdue_count,
      count(*) FILTER (WHERE g.last_sent IS NULL)::bigint AS not_sent_count,
      count(*) FILTER (WHERE g.last_sent IS NOT NULL)::bigint AS sent_count,
      coalesce(sum(g.total), 0)::numeric AS debt_total
    FROM grouped g
  ),
  matched AS (
    SELECT g.*
    FROM grouped g
    WHERE
      (p_tab = 'all'
        OR (p_tab = 'overdue' AND g.overdue)
        OR (p_tab = 'not_sent' AND g.last_sent IS NULL)
        OR (p_tab = 'sent' AND g.last_sent IS NOT NULL))
      AND (
        v_q = ''
        OR strpos(public.nl_normalize_query(g.name), v_q) > 0
        OR strpos(g.phone, v_q) > 0
        OR EXISTS (
          SELECT 1
          FROM unnest(g.activation_numbers) AS line(number)
          WHERE strpos(public.nl_normalize_query(line.number), v_q) > 0
        )
      )
  ),
  candidates AS (
    SELECT m.*
    FROM matched m
    WHERE p_cursor_customer_id IS NULL
      OR m.overdue < p_cursor_overdue
      OR (m.overdue = p_cursor_overdue AND m.total < p_cursor_total)
      OR (m.overdue = p_cursor_overdue AND m.total = p_cursor_total
          AND m.customer_id > p_cursor_customer_id)
    ORDER BY m.overdue DESC, m.total DESC, m.customer_id ASC
    LIMIT p_page_size + 1
  ),
  page AS (
    SELECT *
    FROM candidates
    ORDER BY overdue DESC, total DESC, customer_id ASC
    LIMIT p_page_size
  ),
  page_invoices AS (
    -- Only the customers on this page reach the JSON build.
    SELECT
      i.customer_id,
      jsonb_agg(
        jsonb_build_object(
          'id', i.id,
          'invoice_number', i.invoice_number,
          'amount', i.amount,
          'due_date', i.due_date,
          'billing_period', i.billing_period,
          'payment_deadline_at', i.payment_deadline_at,
          'payment_request_sent_at', i.payment_request_sent_at,
          'payment_notes', i.payment_notes,
          'transfer_from', i.transfer_from,
          'paid_at', i.paid_at,
          'status', i.status,
          'subscription_id', i.subscription_id,
          'customer_id', i.customer_id,
          'customer', jsonb_build_object(
            'id', c.id,
            'name', c.name,
            'whatsapp_number', c.whatsapp_number,
            'renewal_number', c.renewal_number,
            'status', c.status,
            'is_vip', c.is_vip
          ),
          'deadline_at', public.nl_invoice_deadline(
            i.payment_deadline_at,
            i.billing_period,
            s.renewal_day,
            i.due_date
          ),
          'subscription', CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', s.id,
            'package_name', s.package_name,
            'package_type', s.package_type,
            'size_gb', s.size_gb,
            'renewal_day', s.renewal_day,
            'activation_number', s.activation_number,
            'line_number', s.line_number,
            'label', s.label,
            'family_number', s.family_number
          ) END
        ) ORDER BY i.due_date ASC, i.id ASC
      ) AS invoices
    FROM page pg
    JOIN public.invoices i
      ON i.customer_id = pg.customer_id
     AND i.tenant_id = p_tenant_id
    JOIN public.customers c
      ON c.id = i.customer_id
     AND c.tenant_id = i.tenant_id
    LEFT JOIN public.subscriptions s
      ON s.id = i.subscription_id
     AND s.tenant_id = i.tenant_id
    WHERE i.status = 'pending'
      AND c.status IS DISTINCT FROM 'archived'
    GROUP BY i.customer_id
  )
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'customer_id', pg.customer_id,
      'name', pg.name,
      'phone', pg.phone,
      'is_vip', pg.is_vip,
      'total', pg.total,
      'overdue', pg.overdue,
      'last_sent', pg.last_sent,
      'invoices', coalesce(pi.invoices, '[]'::jsonb)
    ) ORDER BY pg.overdue DESC, pg.total DESC, pg.customer_id ASC), '[]'::jsonb),
    (SELECT count(*) > p_page_size FROM candidates),
    (SELECT jsonb_build_object(
      'all', c.all_count,
      'overdue', c.overdue_count,
      'not_sent', c.not_sent_count,
      'sent', c.sent_count
    ) FROM counts c),
    (SELECT c.debt_total FROM counts c)
  INTO v_rows, v_has_more, v_counts, v_total_debt
  FROM page pg
  LEFT JOIN page_invoices pi ON pi.customer_id = pg.customer_id;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'has_more', v_has_more,
    'counts', v_counts,
    'total_debt', v_total_debt
  );
END;
$$;

REVOKE ALL ON FUNCTION public.debts_page(uuid, text, text, int, boolean, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debts_page(uuid, text, text, int, boolean, numeric, uuid) TO authenticated;
