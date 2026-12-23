-- Two corrections to the public price list, found on a real merchant account.
--
-- 1. Each package now carries its type, so the customer card can label an Air
--    package the way the app does (Home 4G) instead of guessing from the name.
-- 2. Every section the account owns is returned, even one with no visible
--    packages. The customer's page can then switch sections and the background
--    tint follows the picked one; an empty section shows a short empty state.

CREATE OR REPLACE FUNCTION public.public_price_list(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user uuid;
  v_sections jsonb;
BEGIN
  IF p_token IS NULL OR p_token = '' THEN
    RETURN NULL;
  END IF;
  SELECT user_id INTO v_user FROM public.merchant_price_links WHERE token = p_token;
  IF v_user IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(jsonb_agg(section ORDER BY section->>'key'), '[]'::jsonb)
    INTO v_sections
  FROM (
    SELECT jsonb_build_object(
      'key', CASE WHEN t.slug LIKE 'we-%' THEN 'we' ELSE 'etisalat' END,
      'name', CASE WHEN t.slug LIKE 'we-%' THEN 'باقات وي' ELSE 'باقات اتصالات' END,
      'business', coalesce(nullif(ts.business_name, ''), t.name),
      'whatsapp', coalesce(nullif(ts.business_phone, ''), c.connected_phone, ''),
      'packages', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', p.id,
                 'name', p.name,
                 'type', p.type,
                 'price', p.price,
                 'size_gb', p.size_gb,
                 'minutes', p.minutes,
                 'notes', p.notes
               ) ORDER BY (p.type = 'air'), p.price, p.name)
        FROM public.packages p
        WHERE p.tenant_id = t.id
          AND p.is_active
          AND p.is_public
      ), '[]'::jsonb)
    ) AS section
    FROM public.tenants t
    JOIN public.tenant_memberships m
      ON m.tenant_id = t.id
     AND m.user_id = v_user
     AND m.status = 'active'
     AND m.role = 'owner'
    LEFT JOIN public.tenant_settings ts ON ts.tenant_id = t.id
    LEFT JOIN public.tenant_whatsapp_connection_assignments a ON a.tenant_id = t.id
    LEFT JOIN public.account_whatsapp_connections c ON c.id = a.connection_id
    WHERE t.status IN ('active', 'trial')
  ) sections;

  RETURN jsonb_build_object('sections', v_sections);
END;
$$;
REVOKE ALL ON FUNCTION public.public_price_list(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_price_list(text) TO anon, authenticated;
