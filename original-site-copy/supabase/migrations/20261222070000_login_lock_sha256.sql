-- The login lock's IP fingerprint used extensions.digest, which needs pgcrypto to be
-- visible inside a SECURITY DEFINER function. It is not, so both lock RPCs failed and
-- no failure was ever recorded. Use the built-in sha256 over the converted text instead.

CREATE OR REPLACE FUNCTION private.login_request_ip_fingerprint()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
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
  RETURN pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_ip, 'UTF8')), 'hex');
END;
$function$;
