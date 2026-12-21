-- Server-side keyset pagination for reserved booking customers.
CREATE OR REPLACE FUNCTION public.nl_normalize_query(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT translate(lower(btrim(coalesce(p_text, ''))),
    '٠١٢٣٤٥٦٧٨٩أإآةى', '0123456789اااهي');
$$;

CREATE OR REPLACE FUNCTION public.booking_customers_page(
  p_tenant_id uuid, p_renewal_day int, p_page_size int DEFAULT 40,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_customer_id uuid DEFAULT NULL, p_search_text text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  v_q text := public.nl_normalize_query(p_search_text);
  v_digits text := regexp_replace(public.nl_normalize_query(p_search_text), '[^0-9]', '', 'g');
  v_rows jsonb; v_has_more boolean; v_reserved_count bigint; v_day1_count bigint; v_day15_count bigint;
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF p_page_size < 1 OR p_page_size > 100 THEN RAISE EXCEPTION 'Invalid page size'; END IF;
  IF p_renewal_day IS NOT NULL AND p_renewal_day NOT IN (1,15) THEN RAISE EXCEPTION 'Invalid renewal day'; END IF;

  SELECT count(*),
    count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=1)),
    count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=15))
  INTO v_reserved_count,v_day1_count,v_day15_count
  FROM public.customers c WHERE c.tenant_id=p_tenant_id AND c.status='reserved';

  WITH matched AS (
    SELECT c.* FROM public.customers c
    WHERE c.tenant_id=p_tenant_id AND c.status='reserved'
      AND (p_renewal_day IS NULL OR EXISTS (
        SELECT 1 FROM public.subscriptions s WHERE s.tenant_id=c.tenant_id AND s.customer_id=c.id AND s.status='active' AND s.renewal_day=p_renewal_day
      ))
      AND (v_q='' OR strpos(public.nl_normalize_query(c.name),v_q)>0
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
$$;

REVOKE ALL ON FUNCTION public.nl_normalize_query(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.nl_normalize_query(text) TO authenticated;
REVOKE ALL ON FUNCTION public.booking_customers_page(uuid,int,integer,timestamptz,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.booking_customers_page(uuid,int,integer,timestamptz,uuid,text) TO authenticated;
