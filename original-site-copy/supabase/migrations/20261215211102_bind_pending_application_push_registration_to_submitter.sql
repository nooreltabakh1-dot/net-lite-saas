ALTER TABLE public.tenant_applications
  ADD COLUMN IF NOT EXISTS push_registration_token_hash text,
  ADD COLUMN IF NOT EXISTS push_registration_token_expires_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tenant_applications'::regclass
      AND conname = 'tenant_applications_push_registration_token_pair_check'
  ) THEN
    ALTER TABLE public.tenant_applications
      ADD CONSTRAINT tenant_applications_push_registration_token_pair_check
      CHECK (
        (push_registration_token_hash IS NULL AND push_registration_token_expires_at IS NULL)
        OR
        (
          push_registration_token_hash ~ '^[0-9a-f]{64}$'
          AND push_registration_token_expires_at IS NOT NULL
        )
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.tenant_applications'::regclass
      AND conname = 'tenant_applications_push_registration_token_expiry_check'
  ) THEN
    ALTER TABLE public.tenant_applications
      ADD CONSTRAINT tenant_applications_push_registration_token_expiry_check
      CHECK (
        push_registration_token_expires_at IS NULL
        OR push_registration_token_expires_at > created_at
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS tenant_applications_push_registration_token_hash_uidx
  ON public.tenant_applications (push_registration_token_hash)
  WHERE push_registration_token_hash IS NOT NULL;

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
BEGIN
  IF p_push_registration_token_hash IS NULL
     OR p_push_registration_token_hash !~ '^[0-9a-f]{64}$'
     OR p_push_registration_token_expires_at IS NULL
     OR p_push_registration_token_expires_at <= now()
     OR p_push_registration_token_expires_at > now() + interval '1 day' THEN
    RAISE EXCEPTION 'Invalid push registration capability.'
      USING ERRCODE = '22023';
  END IF;

  v_id := public.submit_tenant_application(
    p_contact_name,
    p_business_name,
    p_email,
    p_phone,
    p_notes
  );

  UPDATE public.tenant_applications
  SET push_registration_token_hash = p_push_registration_token_hash,
      push_registration_token_expires_at = p_push_registration_token_expires_at
  WHERE id = v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_tenant_application(text,text,text,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_tenant_application(text,text,text,text,text,text,timestamptz)
  TO service_role;
