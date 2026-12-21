-- Group pending invoices by customer before keyset pagination.
-- Deadline calculations stay centralized in public.nl_invoice_deadline.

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

  WITH invoice_rows AS (
    SELECT
      i.id,
      i.customer_id,
      i.subscription_id,
      i.invoice_number,
      i.amount,
      i.due_date,
      i.billing_period,
      i.payment_deadline_at,
      i.payment_request_sent_at,
      i.payment_notes,
      i.transfer_from,
      i.paid_at,
      i.status,
      c.name AS customer_name,
      c.whatsapp_number,
      c.renewal_number,
      c.is_vip,
      c.status AS customer_status,
      s.id AS sub_id,
      s.package_name,
      s.package_type,
      s.size_gb,
      s.renewal_day,
      s.activation_number,
      s.line_number,
      s.label,
      s.family_number,
      public.nl_invoice_deadline(
        i.payment_deadline_at,
        i.billing_period,
        s.renewal_day,
        i.due_date
      ) AS deadline_at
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
      r.customer_id,
      max(r.customer_name) AS name,
      coalesce(nullif(max(r.whatsapp_number), ''), max(r.renewal_number), '') AS phone,
      bool_or(coalesce(r.is_vip, false)) AS is_vip,
      (array_agg(r.customer_status))[1] AS customer_status,
      sum(r.amount)::numeric AS total,
      bool_or(now() > r.deadline_at) AS overdue,
      max(r.payment_request_sent_at) AS last_sent,
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'invoice_number', r.invoice_number,
          'amount', r.amount,
          'due_date', r.due_date,
          'billing_period', r.billing_period,
          'payment_deadline_at', r.payment_deadline_at,
          'payment_request_sent_at', r.payment_request_sent_at,
          'payment_notes', r.payment_notes,
          'transfer_from', r.transfer_from,
          'paid_at', r.paid_at,
          'status', r.status,
          'subscription_id', r.subscription_id,
          'customer_id', r.customer_id,
          'customer', jsonb_build_object(
            'id', r.customer_id,
            'name', r.customer_name,
            'whatsapp_number', r.whatsapp_number,
            'renewal_number', r.renewal_number,
            'status', r.customer_status,
            'is_vip', r.is_vip
          ),
          'deadline_at', r.deadline_at,
          'subscription', CASE WHEN r.sub_id IS NULL THEN NULL ELSE jsonb_build_object(
            'id', r.sub_id,
            'package_name', r.package_name,
            'package_type', r.package_type,
            'size_gb', r.size_gb,
            'renewal_day', r.renewal_day,
            'activation_number', r.activation_number,
            'line_number', r.line_number,
            'label', r.label,
            'family_number', r.family_number
          ) END
        ) ORDER BY r.due_date ASC, r.id ASC
      ) AS invoices
    FROM invoice_rows r
    GROUP BY r.customer_id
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
          FROM jsonb_array_elements(g.invoices) AS invoice(value)
          WHERE strpos(
            public.nl_normalize_query(invoice.value #>> '{subscription,activation_number}'),
            v_q
          ) > 0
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
  )
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'customer_id', p.customer_id,
      'name', p.name,
      'phone', p.phone,
      'is_vip', p.is_vip,
      'total', p.total,
      'overdue', p.overdue,
      'last_sent', p.last_sent,
      'invoices', p.invoices
    ) ORDER BY p.overdue DESC, p.total DESC, p.customer_id ASC), '[]'::jsonb),
    (SELECT count(*) > p_page_size FROM candidates),
    (SELECT jsonb_build_object(
      'all', c.all_count,
      'overdue', c.overdue_count,
      'not_sent', c.not_sent_count,
      'sent', c.sent_count
    ) FROM counts c),
    (SELECT c.debt_total FROM counts c)
  INTO v_rows, v_has_more, v_counts, v_total_debt
  FROM page p;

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
