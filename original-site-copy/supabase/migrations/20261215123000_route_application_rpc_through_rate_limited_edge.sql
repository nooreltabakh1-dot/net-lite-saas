-- The browser must no longer be able to bypass the IP-aware Edge Function
-- and invoke the privileged public onboarding RPC directly.
REVOKE ALL ON FUNCTION public.submit_tenant_application(text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_tenant_application(text, text, text, text, text)
  TO service_role;

-- A rejected application must not permanently reserve an unrelated company's
-- email address. Pending/inviting/approved identities remain protected.
CREATE OR REPLACE FUNCTION public.enforce_one_tenant_application_per_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  normalized_email text;
  email_identity text;
  excluded_application_id uuid := NULL;
BEGIN
  normalized_email := pg_catalog.lower(pg_catalog.btrim(NEW.email));
  NEW.email := normalized_email;

  IF normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' THEN
    RAISE EXCEPTION 'A valid email address is required.'
      USING ERRCODE = '23514',
            CONSTRAINT = 'tenant_applications_email_check';
  END IF;

  email_identity := public.tenant_application_email_identity(normalized_email);

  IF TG_OP = 'UPDATE' THEN
    excluded_application_id := OLD.id;
  END IF;

  -- Always re-check on updates, even when the email is unchanged: a rejected
  -- request may be reactivated while another request has since reserved the
  -- same canonical identity.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(email_identity, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.tenant_applications AS existing
    WHERE public.tenant_application_email_identity(existing.email) = email_identity
      AND existing.id IS DISTINCT FROM excluded_application_id
      AND existing.status <> 'rejected'
  ) THEN
    RAISE EXCEPTION 'An onboarding request already exists for this email address.'
      USING ERRCODE = '23505',
            CONSTRAINT = 'tenant_applications_one_request_per_email';
  END IF;

  RETURN NEW;
END;
$function$;
