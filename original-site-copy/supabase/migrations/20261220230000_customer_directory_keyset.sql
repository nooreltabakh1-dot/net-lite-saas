-- Keyset-paginated customer directory. Invoker rights preserve the caller's RLS context.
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
          WHEN 'name' THEN translate(lower(coalesce(c.name,'')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || v_q || '%'
          WHEN 'whatsapp' THEN v_digits <> '' AND regexp_replace(translate(coalesce(c.whatsapp_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%'
          WHEN 'renewal' THEN v_digits <> '' AND regexp_replace(translate(coalesce(c.renewal_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%'
          WHEN 'activation' THEN EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id AND v_digits <> '' AND regexp_replace(translate(coalesce(s.activation_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%')
          WHEN 'family' THEN EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=p_tenant_id AND s.customer_id=c.id AND v_digits <> '' AND regexp_replace(translate(coalesce(s.family_number,''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g') LIKE '%' || v_digits || '%')
          ELSE (
            translate(lower(coalesce(c.name,'')), 'أإآةى', 'اااهى') LIKE '%' || v_q || '%' OR
            translate(lower(coalesce(c.notes,'')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || v_q || '%' OR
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
                AND (translate(lower(coalesce(s.label,'')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || v_q || '%'
                  OR translate(lower(coalesce(s.package_name,'')), '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهى') LIKE '%' || v_q || '%')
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

REVOKE ALL ON FUNCTION public.customer_directory_page(uuid, integer, timestamptz, uuid, text, text, uuid, text, integer, text, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_directory_page(uuid, integer, timestamptz, uuid, text, text, uuid, text, integer, text, text, boolean, boolean) TO authenticated;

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
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.customer_directory_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_directory_counts(uuid) TO authenticated;

-- The id tie-breaker is part of both ORDER BY and the tuple cursor predicate,
-- so include it in the existing tenant/created_at index for the full keyset order.
DROP INDEX IF EXISTS public.customers_tenant_created_idx;
CREATE INDEX customers_tenant_created_idx
  ON public.customers (tenant_id, created_at DESC, id DESC);
