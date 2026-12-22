-- Login attempt tracking for the merchant login form.
--
-- Two things live here:
--  1. A per (email, client-IP) failure counter that locks the login form after five
--     wrong passwords, so a guessing script cannot keep hammering one account.
--  2. An existence check the login page uses to tell "this email has no account"
--     from "wrong password". Supabase auth answers both with the same message, so
--     the page cannot separate them on its own. This deliberately confirms whether
--     an email is registered; it is what the product asked for.

CREATE TABLE IF NOT EXISTS private.login_attempt_locks (
  email text NOT NULL CHECK (pg_catalog.char_length(email) BETWEEN 3 AND 254),
  ip_fingerprint text NOT NULL CHECK (ip_fingerprint ~ '^[0-9a-f]{64}$'),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (email, ip_fingerprint)
);
REVOKE ALL ON TABLE private.login_attempt_locks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.login_attempt_locks TO service_role;

-- The caller's IP as PostgREST sees it, hashed so the raw address is never stored.
CREATE OR REPLACE FUNCTION private.login_request_ip_fingerprint()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private, extensions
AS $function$
DECLARE
  v_headers jsonb;
  v_ip text;
BEGIN
  BEGIN
    v_headers := pg_catalog.current_setting('request.headers', true)::jsonb;
  EXCEPTION WHEN others THEN
    v_headers := NULL;
  END;
  v_ip := pg_catalog.btrim(pg_catalog.split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1));
  IF v_ip = '' THEN
    v_ip := 'unknown';
  END IF;
  RETURN pg_catalog.encode(extensions.digest(v_ip, 'sha256'), 'hex');
END;
$function$;

CREATE OR REPLACE FUNCTION public.login_lock_status(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  v_ip text := private.login_request_ip_fingerprint();
  v_locked_until timestamptz;
BEGIN
  IF pg_catalog.char_length(v_email) < 3 THEN
    RETURN pg_catalog.jsonb_build_object('locked', false, 'retry_after_seconds', 0);
  END IF;
  SELECT locked_until INTO v_locked_until
  FROM private.login_attempt_locks
  WHERE email = v_email AND ip_fingerprint = v_ip;

  IF v_locked_until IS NOT NULL AND v_locked_until > pg_catalog.now() THEN
    RETURN pg_catalog.jsonb_build_object(
      'locked', true,
      'retry_after_seconds', pg_catalog.ceil(EXTRACT(EPOCH FROM (v_locked_until - pg_catalog.now())))::integer
    );
  END IF;
  RETURN pg_catalog.jsonb_build_object('locked', false, 'retry_after_seconds', 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.register_login_failure(p_email text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  v_ip text := private.login_request_ip_fingerprint();
  v_now timestamptz := pg_catalog.now();
  v_count integer;
  v_locked_until timestamptz;
  v_minutes integer;
BEGIN
  IF pg_catalog.char_length(v_email) < 3 THEN
    RETURN pg_catalog.jsonb_build_object('locked', false, 'retry_after_seconds', 0, 'failed_count', 0);
  END IF;

  -- Forget counters that are a day old so the table stays small.
  DELETE FROM private.login_attempt_locks WHERE updated_at < v_now - interval '24 hours';

  INSERT INTO private.login_attempt_locks AS current_row (email, ip_fingerprint, failed_count, locked_until, updated_at)
  VALUES (v_email, v_ip, 1, NULL, v_now)
  ON CONFLICT (email, ip_fingerprint) DO UPDATE
  SET
    failed_count = current_row.failed_count + 1,
    updated_at = v_now
  RETURNING failed_count INTO v_count;

  -- Five wrong passwords lock the form; each further failure doubles the wait, capped at an hour.
  IF v_count >= 5 THEN
    v_minutes := LEAST(15 * pg_catalog.power(2, LEAST(v_count - 5, 2))::integer, 60);
    v_locked_until := v_now + pg_catalog.make_interval(mins => v_minutes);
    UPDATE private.login_attempt_locks
    SET locked_until = v_locked_until, updated_at = v_now
    WHERE email = v_email AND ip_fingerprint = v_ip;
    RETURN pg_catalog.jsonb_build_object(
      'locked', true,
      'retry_after_seconds', v_minutes * 60,
      'failed_count', v_count
    );
  END IF;

  RETURN pg_catalog.jsonb_build_object('locked', false, 'retry_after_seconds', 0, 'failed_count', v_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.clear_login_failures(p_email text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
DECLARE
  v_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  v_ip text := private.login_request_ip_fingerprint();
BEGIN
  DELETE FROM private.login_attempt_locks WHERE email = v_email AND ip_fingerprint = v_ip;
END;
$function$;

CREATE OR REPLACE FUNCTION public.login_email_registered(p_email text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE pg_catalog.lower(email) = pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')))
  );
$function$;

REVOKE ALL ON FUNCTION public.login_lock_status(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_login_failure(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clear_login_failures(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.login_email_registered(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.login_lock_status(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_login_failure(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clear_login_failures(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.login_email_registered(text) TO anon, authenticated, service_role;
