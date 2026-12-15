-- 1) Restrict default EXECUTE privileges for future public functions.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

DO $block$
BEGIN
  IF pg_catalog.pg_has_role(current_user, 'supabase_admin', 'MEMBER') THEN
    EXECUTE
      'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
       REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated';
  ELSE
    RAISE WARNING
      'Skipped supabase_admin function defaults: migration role is not a member';
  END IF;
END;
$block$;

-- 2) Make the 7-argument onboarding RPC independent, preserving the
-- exact validation and insert behavior of the previous 5-argument RPC.
CREATE OR REPLACE FUNCTION public.submit_tenant_application(
  p_contact_name text,
  p_business_name text,
  p_email text,
  p_phone text,
  p_notes text,
  p_push_registration_token_hash text,
  p_push_registration_token_expires_at timestamptz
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
  IF p_push_registration_token_hash IS NULL
     OR p_push_registration_token_hash !~ '^[0-9a-f]{64}$'
     OR p_push_registration_token_expires_at IS NULL
     OR p_push_registration_token_expires_at <= now()
     OR p_push_registration_token_expires_at > now() + interval '1 day' THEN
    RAISE EXCEPTION 'Invalid push registration capability.'
      USING ERRCODE = '22023';
  END IF;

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

  UPDATE public.tenant_applications
  SET push_registration_token_hash = p_push_registration_token_hash,
      push_registration_token_expires_at = p_push_registration_token_expires_at
  WHERE id = v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_tenant_application(
  text, text, text, text, text, text, timestamptz
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.submit_tenant_application(
  text, text, text, text, text, text, timestamptz
) TO service_role;

DROP FUNCTION public.submit_tenant_application(
  text, text, text, text, text
);

-- 3) Return only old, unreferenced Storage objects. NULL paths lists candidates;
-- passing the candidate paths again performs the immediate pre-delete recheck.
CREATE OR REPLACE FUNCTION public.get_orphaned_storage_paths(
  p_bucket_id text,
  p_paths text[] DEFAULT NULL,
  p_limit integer DEFAULT 100
)
RETURNS TABLE(object_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_bucket_id IS NULL
     OR p_bucket_id NOT IN ('invoice-images', 'platform-subscription-proofs') THEN
    RAISE EXCEPTION 'Unsupported Storage bucket' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT o.name::text
  FROM storage.objects AS o
  WHERE o.bucket_id = p_bucket_id
    AND o.created_at < now() - interval '24 hours'
    AND (p_paths IS NULL OR o.name = ANY(p_paths))
    AND (
      p_bucket_id <> 'invoice-images'
      OR NOT EXISTS (
        SELECT 1 FROM public.invoices AS i WHERE i.image_path = o.name
      )
    )
    AND (
      p_bucket_id <> 'platform-subscription-proofs'
      OR NOT EXISTS (
        SELECT 1 FROM public.platform_subscription_requests AS r
        WHERE r.proof_path = o.name
      )
    )
    AND (
      p_bucket_id <> 'invoice-images'
      OR NOT EXISTS (
        SELECT 1 FROM public.invoice_image_cleanup_queue AS q WHERE q.path = o.name
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.tenant_account_deletion_storage_items AS d
      WHERE d.bucket_id = p_bucket_id
        AND d.object_path = o.name
    )
  ORDER BY o.created_at ASC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 100);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_orphaned_storage_paths(text, text[], integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_orphaned_storage_paths(text, text[], integer)
  TO service_role;
