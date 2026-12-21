-- The join request now records which section the merchant asked to join, and the submit function
-- takes it as an argument. The old seven-argument signature is dropped so there is one way in.
--
-- Generated from the live definition of submit_tenant_application; the only changes are the extra
-- p_requested_section parameter, its validation, and the column in the insert.

ALTER TABLE public.tenant_applications
  ADD COLUMN IF NOT EXISTS requested_section text NOT NULL DEFAULT 'etisalat';

ALTER TABLE public.tenant_applications
  DROP CONSTRAINT IF EXISTS tenant_applications_requested_section_check;
ALTER TABLE public.tenant_applications
  ADD CONSTRAINT tenant_applications_requested_section_check
  CHECK (requested_section IN ('we', 'etisalat'));

DROP FUNCTION IF EXISTS public.submit_tenant_application(text, text, text, text, text, text, timestamp with time zone);

CREATE OR REPLACE FUNCTION public.submit_tenant_application(p_contact_name text, p_business_name text, p_email text, p_phone text, p_notes text, p_requested_section text, p_push_registration_token_hash text, p_push_registration_token_expires_at timestamp with time zone) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$ DECLARE v_id uuid; v_email text; BEGIN IF p_push_registration_token_hash IS NULL OR p_push_registration_token_hash !~ '^[0-9a-f]{64}$' OR p_push_registration_token_expires_at IS NULL OR p_push_registration_token_expires_at <= now() OR p_push_registration_token_expires_at > now() + interval '1 day' THEN RAISE EXCEPTION 'Invalid push registration capability.' USING ERRCODE = '22023'; END IF; IF pg_catalog.char_length(pg_catalog.btrim(p_contact_name)) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'اكتب اسمك بشكل صحيح' USING ERRCODE = '22023'; END IF; IF pg_catalog.char_length(pg_catalog.btrim(p_business_name)) NOT BETWEEN 2 AND 160 THEN RAISE EXCEPTION 'اكتب اسم النشاط بشكل صحيح' USING ERRCODE = '22023'; END IF; v_email := pg_catalog.lower(pg_catalog.btrim(p_email)); IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' OR pg_catalog.char_length(v_email) NOT BETWEEN 5 AND 254 THEN RAISE EXCEPTION 'البريد الإلكتروني غير صحيح' USING ERRCODE = '22023'; END IF; IF pg_catalog.char_length(coalesce(p_phone, '')) > 40 OR pg_catalog.char_length(coalesce(p_notes, '')) > 2000 THEN RAISE EXCEPTION 'بيانات الطلب أطول من المسموح' USING ERRCODE = '22023'; END IF; IF p_requested_section IS NULL OR p_requested_section NOT IN ('we', 'etisalat') THEN RAISE EXCEPTION 'اختار القسم اللي عايز تدخل فيه' USING ERRCODE = '22023'; END IF; INSERT INTO public.tenant_applications ( contact_name, business_name, email, phone, notes, requested_section, status, reviewed_at, reviewed_by ) VALUES ( pg_catalog.btrim(p_contact_name), pg_catalog.btrim(p_business_name), v_email, coalesce(pg_catalog.btrim(p_phone), ''), coalesce(pg_catalog.btrim(p_notes), ''), p_requested_section, 'pending', NULL, NULL ) RETURNING id INTO v_id; UPDATE public.tenant_applications SET push_registration_token_hash = p_push_registration_token_hash, push_registration_token_expires_at = p_push_registration_token_expires_at WHERE id = v_id; RETURN v_id; END; $function$
