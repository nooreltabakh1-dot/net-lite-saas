-- Public price list: the merchant shares one link, the customer picks a package
-- and books it on WhatsApp.
--
-- Two package fields make it work: minutes (the second unit beside the gigs) and
-- is_public, the merchant's show/hide switch for the public link. Neither changes
-- what a customer is billed; they are display fields only.

ALTER TABLE public.packages
  ADD COLUMN IF NOT EXISTS minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT true;

-- One unguessable token per merchant account, not per section: the same link shows
-- every section the account owns. No policy is created, so only the two functions
-- below (SECURITY DEFINER) can read or write it.
CREATE TABLE IF NOT EXISTS public.merchant_price_links (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.merchant_price_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.merchant_price_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.merchant_price_links TO service_role;

-- The signed-in merchant's own link token, created the first time it is asked for.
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

-- What the customer's page reads. Anonymous callers get exactly this: the section
-- names, the merchant's booking number and the packages marked visible and active.
-- Nothing else about the account is exposed.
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

  -- A section with nothing to sell would be an empty tab on the customer's page.
  SELECT coalesce(jsonb_agg(item ORDER BY item->>'key'), '[]'::jsonb)
    INTO v_sections
  FROM jsonb_array_elements(v_sections) AS item
  WHERE jsonb_array_length(item->'packages') > 0;

  RETURN jsonb_build_object('sections', v_sections);
END;
$$;
REVOKE ALL ON FUNCTION public.public_price_list(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_price_list(text) TO anon, authenticated;
