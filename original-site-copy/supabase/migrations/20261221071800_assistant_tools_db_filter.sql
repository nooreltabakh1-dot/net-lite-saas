-- Assistant-only, tenant-scoped filtering. Existing merchant screens do not call these RPCs.
DROP FUNCTION IF EXISTS public.assistant_match_customers(uuid, text, text, text, date);

CREATE OR REPLACE FUNCTION public.assistant_match_customers(
  p_tenant_id uuid,
  p_status text,
  p_search text,
  p_audience text,
  p_date date,
  p_customer_ids uuid[] DEFAULT NULL,
  p_ids_only boolean DEFAULT false,
  p_limit integer DEFAULT NULL
)
RETURNS TABLE(customer jsonb, total_count bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH params AS (
    SELECT
      translate(lower(btrim(coalesce(p_search, ''))), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') AS q,
      regexp_replace(
        translate(lower(btrim(coalesce(p_search, ''))), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى'),
        '[^0-9]', '', 'g'
      ) AS digits,
      coalesce(p_date, (now() AT TIME ZONE 'Africa/Cairo')::date) AS target_date
  ),
  matched AS (
    SELECT c.*
    FROM public.customers c
    CROSS JOIN params p
    WHERE p_tenant_id = public.current_tenant_id()
      AND c.tenant_id = p_tenant_id
      AND (p_customer_ids IS NULL OR c.id = ANY(p_customer_ids))
      AND (p_status IS NULL OR p_status = 'all' OR c.status = p_status)
      AND (
        p.q = ''
        OR translate(lower(coalesce(c.name, '')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || p.q || '%'
        OR (
          length(p.digits) >= 3 AND (
            regexp_replace(translate(coalesce(c.whatsapp_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
            OR regexp_replace(translate(coalesce(c.renewal_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
            OR EXISTS (
              SELECT 1 FROM public.subscriptions sx
              WHERE sx.tenant_id = p_tenant_id AND sx.customer_id = c.id
                AND (
                  regexp_replace(translate(coalesce(sx.activation_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
                  OR regexp_replace(translate(coalesce(sx.line_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
                  OR regexp_replace(translate(coalesce(sx.family_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
                  OR regexp_replace(translate(coalesce(sx.imei, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || p.digits || '%'
                )
            )
          )
        )
      )
      AND (
        coalesce(p_audience, 'all') = 'all'
        OR (
          p_audience = 'renewals'
          AND c.status = 'active'
          AND EXISTS (
            SELECT 1 FROM public.subscriptions sr
            WHERE sr.tenant_id = p_tenant_id AND sr.customer_id = c.id
              AND sr.status = 'active'
              AND sr.renewal_day = extract(day FROM p.target_date)::integer
              AND (sr.activation_date IS NULL OR sr.activation_date <= p.target_date)
          )
        )
        OR (
          p_audience IN ('unpaid', 'overdue')
          AND c.status <> 'archived'
          AND EXISTS (
            SELECT 1
            FROM public.invoices i
            LEFT JOIN public.subscriptions si
              ON si.id = i.subscription_id AND si.tenant_id = p_tenant_id
            CROSS JOIN params ip
            WHERE i.tenant_id = p_tenant_id
              AND i.customer_id = c.id
              AND i.status = 'pending'
              AND (
                p_audience = 'unpaid'
                OR now() > coalesce(
                  i.payment_deadline_at,
                  (
                    CASE
                      WHEN i.billing_period IS NOT NULL THEN
                        CASE
                          WHEN extract(day FROM i.billing_period)::integer = 15
                            THEN make_date(extract(year FROM i.billing_period)::integer, extract(month FROM i.billing_period)::integer, 14)
                          ELSE (
                            (date_trunc('month', i.billing_period)::date - interval '1 day')::date
                          )
                        END
                      WHEN si.renewal_day IS NOT NULL THEN
                        CASE
                          WHEN si.renewal_day = 15
                            THEN make_date(extract(year FROM i.due_date)::integer, extract(month FROM i.due_date)::integer, 14)
                          ELSE (date_trunc('month', i.due_date)::date + interval '1 month - 1 day')::date
                        END
                      ELSE i.due_date
                    END
                    + time '16:00'
                  ) AT TIME ZONE 'Africa/Cairo'
                )
              )
          )
        )
      )
  ),
  counted AS (
    SELECT m.*, count(*) OVER () AS full_count
    FROM matched m
    ORDER BY m.id
  )
  SELECT
    CASE WHEN p_ids_only THEN jsonb_build_object('id', x.id)
    ELSE to_jsonb(x) || jsonb_build_object(
      'subscriptions',
      coalesce((
        SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at DESC, s.id DESC)
        FROM public.subscriptions s
        WHERE s.tenant_id = p_tenant_id AND s.customer_id = x.id
      ), '[]'::jsonb)
    ) END AS customer,
    x.full_count AS total_count
  FROM counted x
  ORDER BY x.id
  LIMIT p_limit;
$$;

-- Exact recipient lookup: only the explicitly selected IDs in this tenant, with subscriptions.
CREATE OR REPLACE FUNCTION public.assistant_get_customers_by_ids(
  p_tenant_id uuid,
  p_customer_ids uuid[]
)
RETURNS SETOF jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    to_jsonb(c) || jsonb_build_object(
      'subscriptions',
      coalesce((
        SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at DESC, s.id DESC)
        FROM public.subscriptions s
        WHERE s.tenant_id = p_tenant_id AND s.customer_id = c.id
      ), '[]'::jsonb)
    )
  FROM public.customers c
  WHERE p_tenant_id = public.current_tenant_id()
    AND c.tenant_id = p_tenant_id
    AND c.id = ANY(coalesce(p_customer_ids, ARRAY[]::uuid[]))
  ORDER BY c.id;
$$;

CREATE OR REPLACE FUNCTION public.assistant_pending_invoices(
  p_tenant_id uuid,
  p_customer_ids uuid[]
)
RETURNS SETOF jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    to_jsonb(i) || jsonb_build_object(
      'customer', jsonb_build_object('id', c.id, 'name', c.name, 'whatsapp_number', c.whatsapp_number, 'renewal_number', c.renewal_number, 'status', c.status, 'is_vip', c.is_vip),
      'subscription', CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id', s.id, 'package_name', s.package_name, 'package_type', s.package_type, 'size_gb', s.size_gb, 'renewal_day', s.renewal_day, 'activation_number', s.activation_number, 'line_number', s.line_number, 'label', s.label, 'family_number', s.family_number) END
    )
  FROM public.invoices i
  JOIN public.customers c
    ON c.id = i.customer_id AND c.tenant_id = p_tenant_id
  LEFT JOIN public.subscriptions s
    ON s.id = i.subscription_id AND s.tenant_id = p_tenant_id
  WHERE p_tenant_id = public.current_tenant_id()
    AND i.tenant_id = p_tenant_id
    AND i.status = 'pending'
    AND i.customer_id = ANY(coalesce(p_customer_ids, ARRAY[]::uuid[]))
  ORDER BY i.id;
$$;

REVOKE ALL ON FUNCTION public.assistant_match_customers(uuid, text, text, text, date, uuid[], boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_match_customers(uuid, text, text, text, date, uuid[], boolean, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.assistant_get_customers_by_ids(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_get_customers_by_ids(uuid, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.assistant_pending_invoices(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_pending_invoices(uuid, uuid[]) TO authenticated;
