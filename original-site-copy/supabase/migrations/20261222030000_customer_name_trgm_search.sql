-- Serve the customer name search from a trigram index instead of a scan.
--
-- Every list screen matched names with an inline translate(lower(...)) expression or with strpos(),
-- which the planner cannot serve from an index. The normalized name expression now has a gin_trgm
-- index, and the name branch of the paged search functions compares that same expression with LIKE,
-- which pg_trgm accelerates. Phone and line-number branches are untouched.
--
-- LIKE patterns are built from public.nl_escape_like(search term) so a typed % or _ stays literal,
-- the way strpos() treated it before this change.
--
-- renewal_lines_page is deliberately not in this file: its name filter runs on a CTE column
-- (all_lines.customer_name), so no index on public.customers(name) can serve it. Making that page
-- index-usable means moving the name predicate into all_lines, which is a separate change.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- no transaction
-- A concurrent index build cannot run inside the migration transaction.

CREATE INDEX CONCURRENTLY IF NOT EXISTS customers_name_trgm_idx
  ON public.customers USING gin (public.nl_normalize_query(name) gin_trgm_ops);

-- Escape the LIKE metacharacters in a normalized search term so % and _ stay literal.
CREATE OR REPLACE FUNCTION public.nl_escape_like(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT replace(replace(replace(coalesce(p_text, ''), '\', '\\'), '%', '\%'), '_', '\_');
$$;
REVOKE ALL ON FUNCTION public.nl_escape_like(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nl_escape_like(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.customer_directory_page(
  p_tenant_id uuid,
  p_page_size integer DEFAULT 30,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_search_text text DEFAULT NULL,
  p_status text DEFAULT 'active',
  p_package_id uuid DEFAULT NULL,
  p_family_group text DEFAULT NULL,
  p_renewal_day integer DEFAULT NULL,
  p_package_type text DEFAULT NULL,
  p_search_scope text DEFAULT 'any',
  p_is_vip boolean DEFAULT NULL,
  p_renewal_active_only boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
  v_has_more boolean;
  v_q text;
  v_digits text;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_page_size < 1 OR p_page_size > 100 THEN
    RAISE EXCEPTION 'Invalid page size';
  END IF;

  v_q := lower(btrim(coalesce(p_search_text, '')));
  v_q := translate(v_q, '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى');
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');

  WITH candidates AS (
    SELECT c.id, c.tenant_id, c.name, c.whatsapp_number, c.renewal_number,
           c.notes, c.status, c.is_vip, c.created_at
    FROM public.customers c
    WHERE c.tenant_id = p_tenant_id
      AND (p_status IS NULL OR p_status = 'all' OR c.status = p_status)
      AND (p_is_vip IS NULL OR c.is_vip = p_is_vip)
      AND (p_package_id IS NULL OR EXISTS (
        SELECT 1 FROM public.subscriptions s
        WHERE s.tenant_id = p_tenant_id AND s.customer_id = c.id
          AND s.package_id = p_package_id
      ))
      AND (p_renewal_day IS NULL OR EXISTS (
        SELECT 1 FROM public.subscriptions s
        WHERE s.tenant_id = p_tenant_id AND s.customer_id = c.id
          AND (NOT p_renewal_active_only OR s.status = 'active') AND s.renewal_day = p_renewal_day
      ))
      AND (p_package_type IS NULL OR EXISTS (
        SELECT 1 FROM public.subscriptions s
        WHERE s.tenant_id = p_tenant_id AND s.customer_id = c.id
          AND s.package_type = p_package_type
      ))
      AND (p_family_group IS NULL OR EXISTS (
        SELECT 1 FROM public.subscriptions s
        WHERE s.tenant_id = p_tenant_id AND s.customer_id = c.id
          AND regexp_replace(translate(coalesce(s.family_number, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g')
              LIKE '%' || regexp_replace(translate(p_family_group, '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') || '%'
      ))
      AND (
        v_q = '' OR
        CASE p_search_scope
          WHEN 'name' THEN public.nl_normalize_query(c.name) LIKE '%' || public.nl_escape_like(v_q) || '%'
          WHEN 'whatsapp' THEN v_digits <> '' AND regexp_replace(translate(coalesce(c.whatsapp_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%'
          WHEN 'renewal' THEN v_digits <> '' AND regexp_replace(translate(coalesce(c.renewal_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%'
          WHEN 'activation' THEN EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id AND v_digits <> '' AND regexp_replace(translate(coalesce(s.activation_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%')
          WHEN 'family' THEN EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id AND v_digits <> '' AND regexp_replace(translate(coalesce(s.family_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%')
          ELSE (
            public.nl_normalize_query(c.name) LIKE '%' || public.nl_escape_like(v_q) || '%' OR
            translate(lower(coalesce(c.notes,'')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || public.nl_escape_like(v_q) || '%' OR
            (v_digits <> '' AND length(v_digits) >= 3 AND (
              regexp_replace(translate(coalesce(c.whatsapp_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%' OR
              regexp_replace(translate(coalesce(c.renewal_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%' OR
              EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id AND (
                regexp_replace(translate(coalesce(s.activation_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%' OR
                regexp_replace(translate(coalesce(s.line_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%' OR
                regexp_replace(translate(coalesce(s.family_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%' OR
                regexp_replace(translate(coalesce(s.imei,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%'
              ))
            )) OR EXISTS (
              SELECT 1 FROM public.subscriptions s
              WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id
                AND (translate(lower(coalesce(s.label,'')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || public.nl_escape_like(v_q) || '%'
                  OR translate(lower(coalesce(s.package_name,'')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || public.nl_escape_like(v_q) || '%')
            )
          )
        END
      )
      AND (p_cursor_created_at IS NULL OR p_cursor_id IS NULL
        OR (c.created_at, c.id) < (p_cursor_created_at, p_cursor_id))
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT p_page_size + 1
  ),
  page_rows AS (
    SELECT * FROM candidates ORDER BY created_at DESC, id DESC LIMIT p_page_size
  )
  SELECT
    coalesce(jsonb_agg(
      to_jsonb(p) || jsonb_build_object(
        'subscriptions', coalesce((
          SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at DESC, s.id DESC)
          FROM public.subscriptions s
          WHERE s.tenant_id = p_tenant_id AND s.customer_id = p.id
        ), '[]'::jsonb)
      ) ORDER BY p.created_at DESC, p.id DESC
    ), '[]'::jsonb),
    (SELECT count(*) > p_page_size FROM candidates)
  INTO v_rows, v_has_more
  FROM page_rows p;

  RETURN jsonb_build_object('rows', v_rows, 'has_more', v_has_more);
END;
$$;

CREATE OR REPLACE FUNCTION public.booking_customers_page(p_tenant_id uuid, p_renewal_day integer, p_page_size integer DEFAULT 40, p_cursor_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cursor_customer_id uuid DEFAULT NULL::uuid, p_search_text text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
 v_q text := public.nl_normalize_query(p_search_text);
 v_digits text := regexp_replace(public.nl_normalize_query(p_search_text), '[^0-9]', '', 'g');
 v_rows jsonb; v_has_more boolean; v_reserved_count bigint; v_day1_count bigint; v_day15_count bigint;
BEGIN
 IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
 RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
 END IF;
 IF p_page_size < 1 OR p_page_size > 100 THEN RAISE EXCEPTION 'Invalid page size'; END IF;
 IF p_renewal_day IS NOT NULL AND NOT (p_renewal_day = ANY (public.nl_tenant_renewal_days(p_tenant_id))) THEN RAISE EXCEPTION 'Invalid renewal day'; END IF;

 SELECT count(*),
 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=1)),
 count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=(public.nl_tenant_renewal_days(p_tenant_id))[2]))
 INTO v_reserved_count,v_day1_count,v_day15_count
 FROM public.customers c WHERE c.tenant_id=p_tenant_id AND c.status='reserved';

 WITH matched AS (
 SELECT c.* FROM public.customers c
 WHERE c.tenant_id=p_tenant_id AND c.status='reserved'
 AND (p_renewal_day IS NULL OR EXISTS (
 SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=p_renewal_day
 ))
 AND (v_q='' OR public.nl_normalize_query(c.name) LIKE '%' || public.nl_escape_like(v_q) || '%'
 OR strpos(public.nl_normalize_query(c.notes),v_q)>0
 OR EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id
 AND (strpos(public.nl_normalize_query(s.label),v_q)>0 OR strpos(public.nl_normalize_query(s.package_name),v_q)>0))
 OR (length(v_digits)>=3 AND (
 strpos(regexp_replace(coalesce(c.whatsapp_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(c.renewal_number,''),'[^0-9]','','g'),v_digits)>0
 OR EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND (
 strpos(regexp_replace(coalesce(s.activation_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(s.line_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(s.family_number,''),'[^0-9]','','g'),v_digits)>0
 OR strpos(regexp_replace(coalesce(s.imei,''),'[^0-9]','','g'),v_digits)>0
 ))
 ))
 )
 ),
 candidates AS (
 SELECT * FROM matched c
 WHERE p_cursor_created_at IS NULL OR p_cursor_customer_id IS NULL
 OR (c.created_at,c.id)<(p_cursor_created_at,p_cursor_customer_id)
 ORDER BY c.created_at DESC,c.id DESC LIMIT p_page_size+1
 ),
 page AS (SELECT * FROM candidates ORDER BY created_at DESC,id DESC LIMIT p_page_size)
 SELECT coalesce(jsonb_agg(jsonb_build_object(
 'id',p.id,'name',p.name,'notes',p.notes,'whatsapp_number',p.whatsapp_number,
 'renewal_number',p.renewal_number,'status',p.status,'is_vip',p.is_vip,'created_at',p.created_at,
 'subscriptions',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'id',s.id,'status',s.status,'renewal_day',s.renewal_day,'package_name',s.package_name,
 'package_type',s.package_type,'size_gb',s.size_gb,'price',s.price,
 'activation_number',s.activation_number,'line_number',s.line_number,'family_number',s.family_number,
 'label',s.label,'imei',s.imei
 ) ORDER BY s.created_at DESC,s.id DESC) FROM public.subscriptions s
 WHERE s.tenant_id=p.tenant_id AND s.customer_id=p.id),'[]'::jsonb)
 ) ORDER BY p.created_at DESC,p.id DESC),'[]'::jsonb),
 (SELECT count(*)>p_page_size FROM candidates)
 INTO v_rows,v_has_more FROM page p;

 RETURN jsonb_build_object('rows',v_rows,'has_more',v_has_more,
 'reserved_count',v_reserved_count,'day1_count',v_day1_count,'day15_count',v_day15_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.archive_customers_page(
  p_tenant_id uuid,
  p_page_size int DEFAULT 40,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_customer_id uuid DEFAULT NULL,
  p_search_text text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_q text := public.nl_normalize_query(p_search_text);
  v_digits text := regexp_replace(public.nl_normalize_query(p_search_text), '[^0-9]', '', 'g');
  v_rows jsonb;
  v_has_more boolean;
  v_archived_count bigint;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_page_size < 1 OR p_page_size > 100 THEN
    RAISE EXCEPTION 'Invalid page size';
  END IF;

  SELECT count(*)
  INTO v_archived_count
  FROM public.customers c
  WHERE c.tenant_id = p_tenant_id
    AND c.status = 'archived';

  WITH matched AS (
    SELECT c.*
    FROM public.customers c
    WHERE c.tenant_id = p_tenant_id
      AND c.status = 'archived'
      AND (
        v_q = ''
        OR public.nl_normalize_query(c.name) LIKE '%' || public.nl_escape_like(v_q) || '%'
        OR strpos(public.nl_normalize_query(c.notes), v_q) > 0
        OR EXISTS (
          SELECT 1
          FROM public.subscriptions s
          WHERE s.tenant_id = c.tenant_id
            AND s.customer_id = c.id
            AND (
              strpos(public.nl_normalize_query(s.label), v_q) > 0
              OR strpos(public.nl_normalize_query(s.package_name), v_q) > 0
            )
        )
        OR (
          length(v_digits) >= 3
          AND (
            strpos(regexp_replace(coalesce(c.whatsapp_number, ''), '[^0-9]', '', 'g'), v_digits) > 0
            OR strpos(regexp_replace(coalesce(c.renewal_number, ''), '[^0-9]', '', 'g'), v_digits) > 0
            OR EXISTS (
              SELECT 1
              FROM public.subscriptions s
              WHERE s.tenant_id = c.tenant_id
                AND s.customer_id = c.id
                AND (
                  strpos(regexp_replace(coalesce(s.activation_number, ''), '[^0-9]', '', 'g'), v_digits) > 0
                  OR strpos(regexp_replace(coalesce(s.line_number, ''), '[^0-9]', '', 'g'), v_digits) > 0
                  OR strpos(regexp_replace(coalesce(s.family_number, ''), '[^0-9]', '', 'g'), v_digits) > 0
                  OR strpos(regexp_replace(coalesce(s.imei, ''), '[^0-9]', '', 'g'), v_digits) > 0
                )
            )
          )
        )
      )
  ),
  candidates AS (
    SELECT *
    FROM matched c
    WHERE p_cursor_created_at IS NULL
      OR p_cursor_customer_id IS NULL
      OR (c.created_at, c.id) < (p_cursor_created_at, p_cursor_customer_id)
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT p_page_size + 1
  ),
  page AS (
    SELECT *
    FROM candidates
    ORDER BY created_at DESC, id DESC
    LIMIT p_page_size
  )
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'name', p.name,
      'notes', p.notes,
      'whatsapp_number', p.whatsapp_number,
      'renewal_number', p.renewal_number,
      'status', p.status,
      'is_vip', p.is_vip,
      'archived_at', p.archived_at,
      'previous_status', p.previous_status,
      'created_at', p.created_at,
      'subscriptions', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'status', s.status,
          'price', s.price,
          'renewal_day', s.renewal_day,
          'package_name', s.package_name,
          'package_type', s.package_type,
          'size_gb', s.size_gb,
          'label', s.label,
          'activation_number', s.activation_number,
          'line_number', s.line_number,
          'family_number', s.family_number,
          'imei', s.imei
        ) ORDER BY s.created_at DESC, s.id DESC)
        FROM public.subscriptions s
        WHERE s.tenant_id = p.tenant_id
          AND s.customer_id = p.id
      ), '[]'::jsonb)
    ) ORDER BY p.created_at DESC, p.id DESC), '[]'::jsonb),
    (SELECT count(*) > p_page_size FROM candidates)
  INTO v_rows, v_has_more
  FROM page p;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'has_more', v_has_more,
    'archived_count', v_archived_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.assistant_match_customers(p_tenant_id uuid, p_status text, p_search text, p_audience text, p_date date, p_customer_ids uuid[] DEFAULT NULL::uuid[], p_ids_only boolean DEFAULT false, p_limit integer DEFAULT NULL::integer)
 RETURNS TABLE(customer jsonb, total_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
 OR public.nl_normalize_query(c.name) LIKE '%' || public.nl_escape_like(p.q) || '%'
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
 WHEN extract(day FROM i.billing_period)::integer IN (15, 16)
 THEN (i.billing_period - 1)
 ELSE (
 (date_trunc('month', i.billing_period)::date - interval '1 day')::date
 )
 END
 WHEN si.renewal_day IS NOT NULL THEN
 CASE
 WHEN si.renewal_day IN (15, 16)
 THEN (date_trunc('month', i.due_date)::date + (si.renewal_day - 2))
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
$function$;
