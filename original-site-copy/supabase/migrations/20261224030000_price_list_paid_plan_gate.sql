-- The public price list is a paid-plan feature.
--
-- A merchant on the free plan keeps the entry in the app, but the page tells them
-- it is part of the paid plan and points at the upgrade. The gate lives here as
-- well, so an old link a free merchant already has stops answering instead of
-- leaking the package list. "Paid" is the same rule the app already uses for the
-- advanced features: an active paid subscription or an active free trial, plus the
-- owner's free-mode switch and the owner-selected test tenant.

CREATE OR REPLACE FUNCTION public.price_list_allowed(p_user uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF p_user IS NULL THEN
    RETURN false;
  END IF;

  -- The owner can open every merchant without touching individual subscriptions.
  IF EXISTS (SELECT 1 FROM public.platform_billing_settings WHERE id = true AND free_mode = true) THEN
    RETURN true;
  END IF;

  -- The owner-selected test tenant keeps premium features without billing.
  IF EXISTS (
    SELECT 1
    FROM public.platform_release_settings s
    JOIN public.tenant_memberships m ON m.user_id = p_user AND m.status = 'active'
    WHERE s.id = true AND s.test_tenant_id = m.tenant_id
  ) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.platform_subscriptions ps
    JOIN public.tenant_memberships m
      ON m.tenant_id = ps.tenant_id
     AND m.user_id = p_user
     AND m.status = 'active'
    WHERE (ps.status = 'active' AND ps.ends_at IS NOT NULL AND ps.ends_at > now())
       OR (ps.status = 'free' AND ps.trial_ends_at IS NOT NULL AND ps.trial_ends_at > now())
  );
END;
$$;
REVOKE ALL ON FUNCTION public.price_list_allowed(uuid) FROM PUBLIC, anon, authenticated;

-- A free merchant gets no token back, so the page can say what the feature needs
-- instead of showing a link that leads nowhere.
CREATE OR REPLACE FUNCTION public.merchant_price_link()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_token text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NOT public.price_list_allowed(auth.uid()) THEN
    RETURN NULL;
  END IF;
  SELECT token INTO v_token FROM public.merchant_price_links WHERE user_id = auth.uid();
  IF v_token IS NULL THEN
    INSERT INTO public.merchant_price_links(user_id, token)
    VALUES (auth.uid(), replace(gen_random_uuid()::text, '-', ''))
    ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
    RETURNING token INTO v_token;
  END IF;
  RETURN v_token;
END;
$$;
REVOKE ALL ON FUNCTION public.merchant_price_link() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merchant_price_link() TO authenticated;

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
  -- The link only answers while the account is on a paid plan (or its trial).
  IF NOT public.price_list_allowed(v_user) THEN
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
