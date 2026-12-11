-- Enforce one lifetime onboarding request per normalized email.
-- Historical duplicate rows are intentionally preserved; the trigger blocks
-- any new duplicate request without deleting or rewriting existing applications.
CREATE OR REPLACE FUNCTION public.enforce_one_tenant_application_per_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  normalized_email text;
  excluded_application_id uuid := NULL;
BEGIN
  normalized_email := pg_catalog.lower(pg_catalog.btrim(NEW.email));
  NEW.email := normalized_email;

  IF TG_OP = 'UPDATE' THEN
    excluded_application_id := OLD.id;
    IF normalized_email = pg_catalog.lower(pg_catalog.btrim(OLD.email)) THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Serialize concurrent submissions for the same email before checking.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(normalized_email, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.tenant_applications AS existing
    WHERE pg_catalog.lower(pg_catalog.btrim(existing.email)) = normalized_email
      AND existing.id IS DISTINCT FROM excluded_application_id
  ) THEN
    RAISE EXCEPTION 'An onboarding request already exists for this email address.'
      USING ERRCODE = '23505',
            CONSTRAINT = 'tenant_applications_one_request_per_email';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_one_tenant_application_per_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tenant_applications_one_request_per_email
  ON public.tenant_applications;

CREATE TRIGGER tenant_applications_one_request_per_email
BEFORE INSERT OR UPDATE OF email
ON public.tenant_applications
FOR EACH ROW
EXECUTE FUNCTION public.enforce_one_tenant_application_per_email();
