-- Keep anonymous onboarding writes behind one narrowly-scoped RPC.
-- Direct table access stays unavailable to anonymous visitors; application rows
-- remain readable only to the platform owner.
CREATE OR REPLACE FUNCTION public.submit_tenant_application(
  p_contact_name text,
  p_business_name text,
  p_email text,
  p_phone text DEFAULT '',
  p_notes text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_id uuid;
  v_email text;
BEGIN
  IF pg_catalog.char_length(pg_catalog.btrim(p_contact_name)) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'اكتب اسمك بشكل صحيح' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(pg_catalog.btrim(p_business_name)) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'اكتب اسم النشاط بشكل صحيح' USING ERRCODE = '22023';
  END IF;
  v_email := pg_catalog.lower(pg_catalog.btrim(p_email));
  IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
     OR pg_catalog.char_length(v_email) NOT BETWEEN 5 AND 254 THEN
    RAISE EXCEPTION 'البريد الإلكتروني غير صحيح' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.char_length(coalesce(p_phone, '')) > 40
     OR pg_catalog.char_length(coalesce(p_notes, '')) > 2000 THEN
    RAISE EXCEPTION 'بيانات الطلب أطول من المسموح' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.tenant_applications (
    contact_name, business_name, email, phone, notes, status, reviewed_at, reviewed_by
  ) VALUES (
    pg_catalog.btrim(p_contact_name),
    pg_catalog.btrim(p_business_name),
    v_email,
    coalesce(pg_catalog.btrim(p_phone), ''),
    coalesce(pg_catalog.btrim(p_notes), ''),
    'pending',
    NULL,
    NULL
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_tenant_application(text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_tenant_application(text, text, text, text, text)
  TO anon, authenticated;

REVOKE INSERT, SELECT ON TABLE public.tenant_applications FROM anon;
DROP POLICY IF EXISTS "anonymous cannot read tenant applications" ON public.tenant_applications;
REVOKE EXECUTE ON FUNCTION public.tenant_application_email_identity(text)
  FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
