-- Treat Gmail dot/plus aliases as the same mailbox for lifetime onboarding limits.
-- Preserve the submitted address (trimmed/lowercased) for display and delivery;
-- use a separate immutable identity key only for duplicate detection and locking.

CREATE OR REPLACE FUNCTION public.tenant_application_email_identity(input_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN pg_catalog.split_part(pg_catalog.lower(pg_catalog.btrim(input_email)), '@', 2)
         IN ('gmail.com', 'googlemail.com')
    THEN
      pg_catalog.regexp_replace(
        pg_catalog.split_part(
          pg_catalog.split_part(
            pg_catalog.lower(pg_catalog.split_part(pg_catalog.btrim(input_email), '@', 1)),
            '+',
            1
          ),
          '@',
          1
        ),
        '[.]',
        '',
        'g'
      ) || '@gmail.com'
    ELSE pg_catalog.lower(pg_catalog.btrim(input_email))
  END;
$$;

REVOKE ALL ON FUNCTION public.tenant_application_email_identity(text)
  FROM PUBLIC, anon, authenticated;

-- The trigger compares the canonical identity for every existing request.
-- This immutable expression index keeps that lifetime duplicate check scalable.
CREATE INDEX IF NOT EXISTS tenant_applications_email_identity_idx
  ON public.tenant_applications (public.tenant_application_email_identity(email));

CREATE OR REPLACE FUNCTION public.enforce_one_tenant_application_per_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  normalized_email text;
  email_identity text;
  excluded_application_id uuid := NULL;
BEGIN
  normalized_email := pg_catalog.lower(pg_catalog.btrim(NEW.email));
  NEW.email := normalized_email;

  -- Enforce basic email structure at the database boundary as well as in the
  -- browser. This prevents malformed multi-@ addresses from being interpreted
  -- as Gmail aliases and blocking a legitimate mailbox.
  IF normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+

  IF TG_OP = 'UPDATE' THEN
    excluded_application_id := OLD.id;
    IF email_identity = public.tenant_application_email_identity(OLD.email) THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Serialize concurrent submissions for the same canonical mailbox.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(email_identity, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.tenant_applications AS existing
    WHERE public.tenant_application_email_identity(existing.email) = email_identity
      AND existing.id IS DISTINCT FROM excluded_application_id
  ) THEN
    RAISE EXCEPTION 'An onboarding request already exists for this email address.'
      USING ERRCODE = '23505',
            CONSTRAINT = 'tenant_applications_one_request_per_email';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_one_tenant_application_per_email()
  FROM PUBLIC, anon, authenticated;
 THEN
    RAISE EXCEPTION 'A valid email address is required.'
      USING ERRCODE = '23514',
            CONSTRAINT = 'tenant_applications_email_check';
  END IF;

  email_identity := public.tenant_application_email_identity(normalized_email);

  IF TG_OP = 'UPDATE' THEN
    excluded_application_id := OLD.id;
    IF email_identity = public.tenant_application_email_identity(OLD.email) THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Serialize concurrent submissions for the same canonical mailbox.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(email_identity, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.tenant_applications AS existing
    WHERE public.tenant_application_email_identity(existing.email) = email_identity
      AND existing.id IS DISTINCT FROM excluded_application_id
  ) THEN
    RAISE EXCEPTION 'An onboarding request already exists for this email address.'
      USING ERRCODE = '23505',
            CONSTRAINT = 'tenant_applications_one_request_per_email';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_one_tenant_application_per_email()
  FROM PUBLIC, anon, authenticated;
